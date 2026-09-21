import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs';
import { MovieRepository, MovieProcessingStage } from '../repositories/movie.repository.js';
import { MediaAnalyzer, MediaAnalysisResult } from '../services/media-analyzer.service.js';
import { StorageService, SubtitleTrackData } from '../services/storage.service.js';

const execPromise = util.promisify(exec);

export class EtaTracker {
  private startTime: number;
  private totalDurationSec: number;
  private smoothedSpeed: number | null = null;
  private lastDbUpdate = 0;
  private stage: MovieProcessingStage;
  private movieId: string;
  private ladderRenditionsCount: number;

  constructor(movieId: string, totalDurationSec: number, stage: MovieProcessingStage, ladderRenditionsCount = 2) {
    this.movieId = movieId;
    this.totalDurationSec = Math.max(1, totalDurationSec);
    this.stage = stage;
    this.startTime = Date.now();
    this.ladderRenditionsCount = ladderRenditionsCount;
  }

  public setStage(stage: MovieProcessingStage) {
    this.stage = stage;
    this.startTime = Date.now();
    this.smoothedSpeed = null;
  }

  public update(currentMediaSec: number, speedVal?: number) {
    const elapsedSec = (Date.now() - this.startTime) / 1000;
    if (elapsedSec < 3) return; // Allow 3s for initial FFmpeg stabilization

    let currentSpeed = speedVal && speedVal > 0.05 ? speedVal : (currentMediaSec / Math.max(0.1, elapsedSec));
    if (currentSpeed < 0.1) currentSpeed = 0.5;

    // Exponential smoothing: 80% history, 20% instantaneous
    this.smoothedSpeed = this.smoothedSpeed === null
      ? currentSpeed
      : 0.8 * this.smoothedSpeed + 0.2 * currentSpeed;

    const now = Date.now();
    // Throttle DB updates to once every 5 seconds
    if (now - this.lastDbUpdate < 5000) return;
    this.lastDbUpdate = now;

    const remainingMediaSec = Math.max(0, this.totalDurationSec - currentMediaSec);
    const remainingRealSec = remainingMediaSec / this.smoothedSpeed;

    const targetDate = new Date(now + remainingRealSec * 1000);
    const targetTimeString = targetDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    let firstPlayableEta = '';
    let fullDashEta = '';

    if (this.stage === 'preparing_first_playable') {
      const remainingMinutes = Math.ceil(remainingRealSec / 60);
      firstPlayableEta = `~${targetTimeString} (${remainingMinutes}m remaining)`;

      const estimatedLadderSec = remainingRealSec + (this.totalDurationSec * (this.ladderRenditionsCount * 0.45)) / this.smoothedSpeed;
      const fullDashTarget = new Date(now + estimatedLadderSec * 1000);
      fullDashEta = `~${fullDashTarget.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } else if (this.stage === 'adaptive_processing') {
      firstPlayableEta = 'Watch-ready now';
      const remainingMinutes = Math.ceil(remainingRealSec / 60);
      fullDashEta = `~${targetTimeString} (${remainingMinutes}m remaining)`;
    }

    const progressPct = Math.min(99, Math.floor((currentMediaSec / this.totalDurationSec) * 100));

    MovieRepository.updateProgressDetailed(this.movieId, {
      progress: progressPct,
      stage: this.stage,
      firstPlayableEta,
      fullDashEta,
      encodingSpeed: `${this.smoothedSpeed.toFixed(1)}x`,
    }).catch(() => {});
  }
}

export interface TargetRendition {
  resolution: '360p' | '480p' | '720p' | '1080p';
  width: number;
  height: number;
  bitrate: string;
  bitrateNumeric: number;
}

const MASTER_LADDER: TargetRendition[] = [
  { resolution: '360p', width: 640, height: 360, bitrate: '600k', bitrateNumeric: 600000 },
  { resolution: '480p', width: 854, height: 480, bitrate: '1200k', bitrateNumeric: 1200000 },
  { resolution: '720p', width: 1280, height: 720, bitrate: '2500k', bitrateNumeric: 2500000 },
  { resolution: '1080p', width: 1920, height: 1080, bitrate: '4500k', bitrateNumeric: 4500000 },
];

export class VideoWorker {
  private static activeJobs = new Map<string, { abortController: AbortController; currentProcess?: any }>();

  public static getFfmpegCommand(): string {
    return MediaAnalyzer.getFfmpegCommand();
  }

  public static async cancelJob(movieId: string): Promise<void> {
    const job = VideoWorker.activeJobs.get(movieId);
    if (job) {
      console.log(`[VideoWorker] Aborting active transcode job for movie ${movieId}...`);
      job.abortController.abort();
      if (job.currentProcess) {
        try {
          job.currentProcess.kill('SIGKILL');
        } catch {}
      }
      VideoWorker.activeJobs.delete(movieId);
    }
  }

  private static execJob(
    movieId: string,
    cmd: string,
    options: any = {},
    onProgress?: (mediaSec: number, speed?: number) => void
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const job = VideoWorker.activeJobs.get(movieId);
      if (job?.abortController.signal.aborted) {
        return reject(new Error('Job aborted'));
      }

      const proc = exec(cmd, options, (err, stdout, stderr) => {
        if (job) job.currentProcess = undefined;
        if (err) {
          if (job?.abortController.signal.aborted) {
            return reject(new Error('Job aborted'));
          }
          return reject(err);
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      });

      if (proc.stdout) {
        let currentSpeed = 1;
        proc.stdout.on('data', (chunk: Buffer | string) => {
          const text = chunk.toString();
          const lines = text.split('\n');
          for (const line of lines) {
            const parts = line.trim().split('=');
            if (parts.length === 2) {
              const [key, val] = parts;
              if (key === 'speed') {
                const spd = parseFloat(val.replace('x', ''));
                if (!isNaN(spd) && spd > 0) currentSpeed = spd;
              } else if (key === 'out_time_us') {
                const us = parseInt(val, 10);
                if (!isNaN(us)) {
                  onProgress?.(us / 1000000, currentSpeed);
                }
              }
            }
          }
        });
      }

      if (proc.stderr) {
        proc.stderr.on('data', (chunk: Buffer | string) => {
          const text = chunk.toString();
          const timeMatch = text.match(/time=(\d+):(\d+):(\d+\.?\d*)/);
          const speedMatch = text.match(/speed=\s*([\d\.]+)x/);
          if (timeMatch) {
            const hrs = parseInt(timeMatch[1], 10);
            const mins = parseInt(timeMatch[2], 10);
            const secs = parseFloat(timeMatch[3]);
            const totalSec = hrs * 3600 + mins * 60 + secs;
            const spd = speedMatch ? parseFloat(speedMatch[1]) : undefined;
            onProgress?.(totalSec, spd);
          }
        });
      }

      if (job) {
        job.currentProcess = proc;
      }
    });
  }

  static async processVideoJob(movieId: string, inputFilePath: string): Promise<void> {
    if (this.activeJobs.has(movieId)) {
      console.warn(`[VideoWorker] Job for ${movieId} is already running. Skipping duplicate trigger.`);
      return;
    }

    const abortController = new AbortController();
    this.activeJobs.set(movieId, { abortController });

    console.log(`[WORKER] processing started for movie ${movieId}`);
    await MovieRepository.updateStatus(movieId, 'processing', 10);

    try {
      // 1. Check if FFmpeg CLI is available
      let hasFfmpeg = true;
      const ffmpegCmd = this.getFfmpegCommand();
      try {
        await execPromise(`${ffmpegCmd} -version`);
      } catch {
        hasFfmpeg = false;
      }

      if (abortController.signal.aborted) return;

      if (!hasFfmpeg) {
        console.warn(`[VideoWorker] FFmpeg CLI not available on server. Setting status to ready_original_only`);
        if (StorageService.isS3Configured()) {
          console.log(`[WORKER] S3 sync started for movie ${movieId}`);
          await StorageService.uploadFileToS3(inputFilePath, path.basename(inputFilePath)).catch(() => {});
          console.log(`[WORKER] S3 sync completed for movie ${movieId}`);
        }
        await MovieRepository.updateStatus(movieId, 'ready_original_only', 100);
        return;
      }

      // 2. Perform deep media analysis (containers, codecs, audio tracks, embedded subtitles)
      console.log(`[WORKER] media analysis started for movie ${movieId}`);
      await MovieRepository.updateProgressDetailed(movieId, {
        status: 'processing',
        stage: 'analyzing',
        progress: 5,
        firstPlayableEta: 'Calculating estimate...',
        fullDashEta: 'Calculating estimate...',
      });

      let analysis: MediaAnalysisResult;
      try {
        analysis = await MediaAnalyzer.analyze(inputFilePath);
      } catch (analysisErr: any) {
        console.error(`[WORKER] Media analysis failed for movie ${movieId}:`, analysisErr.message || analysisErr);
        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'processing_failed',
          stage: 'processing_failed',
          progress: 0,
          firstPlayableEta: 'Analysis failed',
          fullDashEta: 'Analysis failed',
        });
        return;
      }

      const totalDurationSec = analysis.duration || 1;
      console.log(`[WORKER] ffprobe completed for movie ${movieId}: duration=${totalDurationSec}s, container=${analysis.container}, streams=${analysis.videoStreams.length}v/${analysis.audioStreams.length}a, isAudioOnly=${analysis.isAudioOnly}`);

      // Persist instant playability immediately upon inspection
      const isPlayable = Boolean(analysis.isOriginalPlayable);
      await MovieRepository.updateOriginalPlayable(movieId, isPlayable);
      if (isPlayable) {
        const movieRecord = await MovieRepository.findById(movieId);
        if (movieRecord) {
          await MovieRepository.updateProgressDetailed(movieId, {
            status: 'playable',
            stage: 'adaptive_processing',
            playableUrl: movieRecord.video_url,
            firstPlayableEta: 'Watch-ready now',
            fullDashEta: 'Calculating estimate...',
            progress: 25,
          });
        }
      } else {
        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'processing',
          stage: 'preparing_first_playable',
          progress: 10,
          firstPlayableEta: 'Calculating estimate...',
          fullDashEta: 'Calculating estimate...',
        });
      }
      console.log(`[WORKER] instant playability confirmed for movie ${movieId}: isOriginalPlayable=${isPlayable}`);

      if (abortController.signal.aborted) return;

      const parentDir = path.dirname(inputFilePath);
      const outputDir = path.basename(parentDir) === movieId ? parentDir : path.join(parentDir, movieId);
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      // 3. Extract Embedded Subtitles if present (e.g. in MKV or MP4)
      await this.extractEmbeddedSubtitles(movieId, inputFilePath, analysis, outputDir);

      // 4. Handle Audio-Only Media (e.g. MP3, FLAC, WAV, OGG, OPUS, AAC, ALAC)
      if (analysis.isAudioOnly) {
        await this.processAudioOnly(movieId, inputFilePath, outputDir);
        return;
      }

      // 5. Video Media: Calculate legal ladder (Strict No-Upscaling Rule)
      const sourceHeight = analysis.videoStreams[0]?.height || 720;
      const legalLadder = MASTER_LADDER.filter((r) => r.height <= sourceHeight);
      const activeLadder = legalLadder.length > 0 ? legalLadder : [MASTER_LADDER[0]];

      const manifestPath = path.join(outputDir, 'manifest.mpd');
      const renditionsMetadata: any[] = [];
      const preservedAudioTracks: any[] = [];

      // 6. For non-browser-playable videos (e.g. MKV + HEVC), generate fast first-playable H.264/AAC representation immediately
      if (!isPlayable) {
        const fastPlayablePath = path.join(outputDir, 'playable.mp4');
        const fastPlayableUrl = `/storage/${movieId}/playable.mp4`;

        // Prioritize first playable Hindi / default audio
        const prioritizedAudioStreams = [...analysis.audioStreams];
        const hindiIndex = prioritizedAudioStreams.findIndex(
          (s) => (s.language && /^(hi|hin|hindi)$/i.test(s.language)) || (s.title && /hindi/i.test(s.title))
        );
        if (hindiIndex > 0) {
          const [hindiStream] = prioritizedAudioStreams.splice(hindiIndex, 1);
          prioritizedAudioStreams.unshift(hindiStream);
        }

        const mapArgs: string[] = ['-map 0:v:0'];
        if (prioritizedAudioStreams.length > 0) {
          mapArgs.push(`-map 0:${prioritizedAudioStreams[0].index}`);
        } else {
          mapArgs.push('-map 0:a:0?');
        }

        const encoderInfo = await VideoWorker.detectBestH264Encoder();
        console.log(`[VideoWorker] Generating fast first-playable representation for ${movieId} via ${encoderInfo.encoder} (Fixed 720p H.264/AAC)...`);

        const tracker = new EtaTracker(movieId, totalDurationSec, 'preparing_first_playable', activeLadder.length);

        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'processing',
          stage: 'preparing_first_playable',
          progress: 10,
          firstPlayableEta: 'Calculating estimate...',
          fullDashEta: 'Calculating estimate...',
        });

        const srcW = analysis.videoStreams[0]?.width || 1920;
        const srcH = analysis.videoStreams[0]?.height || 802;
        const targetH = Math.min(720, srcH);
        let targetW = Math.round((srcW * targetH) / srcH);
        if (targetW % 2 !== 0) targetW -= 1;

        const isHevc = analysis.videoStreams[0]?.codec?.toLowerCase() === 'hevc';
        let primaryCmd: string;

        if (encoderInfo.encoder === 'h264_nvenc' && isHevc) {
          // Full hardware pipeline: NVIDIA CUVID HEVC hardware decode + hardware resize + NVENC encode
          primaryCmd = `${ffmpegCmd} -y -c:v hevc_cuvid -resize ${targetW}x${targetH} -i "${inputFilePath}" ${mapArgs.join(' ')} -c:v h264_nvenc ${encoderInfo.extraArgs} -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
        } else if (encoderInfo.encoder === 'h264_nvenc') {
          // General hardware decode/scale with CUDA
          primaryCmd = `${ffmpegCmd} -y -hwaccel cuda -hwaccel_output_format cuda -i "${inputFilePath}" ${mapArgs.join(' ')} -vf "scale_cuda=${targetW}:${targetH}" -c:v h264_nvenc ${encoderInfo.extraArgs} -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
        } else {
          // Standard hardware/software filter fallback
          primaryCmd = `${ffmpegCmd} -y -i "${inputFilePath}" ${mapArgs.join(' ')} -vf "scale=-2:'min(720,ih)':flags=bicubic" -c:v ${encoderInfo.encoder} ${encoderInfo.extraArgs} -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
        }

        try {
          await this.execJob(movieId, primaryCmd, { cwd: outputDir }, (sec, spd) => tracker.update(sec, spd));
        } catch (encErr: any) {
          if (abortController.signal.aborted) return;
          console.warn(`[VideoWorker] Primary hardware pipeline (${encoderInfo.encoder}) failed, attempting fallback:`, encErr.message);

          if (encoderInfo.encoder === 'h264_nvenc') {
            try {
              // Try NVENC with software scale fallback if hardware decode/scale had a format incompatibility
              const nvencFallbackCmd = `${ffmpegCmd} -y -i "${inputFilePath}" ${mapArgs.join(' ')} -vf "scale=-2:'min(720,ih)':flags=bicubic" -c:v h264_nvenc -preset p1 -cq 24 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
              await this.execJob(movieId, nvencFallbackCmd, { cwd: outputDir }, (sec, spd) => tracker.update(sec, spd));
            } catch (nvFallbackErr: any) {
              if (abortController.signal.aborted) return;
              console.warn('[VideoWorker] NVENC fallback also failed, falling back to libx264 ultrafast:', nvFallbackErr.message);
              const cpuFallbackCmd = `${ffmpegCmd} -y -i "${inputFilePath}" ${mapArgs.join(' ')} -vf "scale=-2:'min(720,ih)':flags=bicubic" -c:v libx264 -preset ultrafast -crf 24 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
              await this.execJob(movieId, cpuFallbackCmd, { cwd: outputDir }, (sec, spd) => tracker.update(sec, spd));
            }
          } else if (encoderInfo.encoder !== 'libx264') {
            const cpuFallbackCmd = `${ffmpegCmd} -y -i "${inputFilePath}" ${mapArgs.join(' ')} -vf "scale=-2:'min(720,ih)':flags=bicubic" -c:v libx264 -preset ultrafast -crf 24 -pix_fmt yuv420p -c:a aac -b:a 192k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${fastPlayablePath}"`;
            await this.execJob(movieId, cpuFallbackCmd, { cwd: outputDir }, (sec, spd) => tracker.update(sec, spd));
          } else {
            throw encErr;
          }
        }

        if (fs.existsSync(fastPlayablePath) && fs.statSync(fastPlayablePath).size > 0) {
          try {
            const directPath = path.join(outputDir, 'direct-play.mp4');
            if (!fs.existsSync(directPath)) {
              fs.copyFileSync(fastPlayablePath, directPath);
            }
            // Seed the 720p rendition immediately from first-playable fast transcode
            const r720Dir = path.join(outputDir, '720p');
            if (!fs.existsSync(r720Dir)) fs.mkdirSync(r720Dir, { recursive: true });
            const r720Path = path.join(r720Dir, 'stream.mp4');
            if (!fs.existsSync(r720Path)) {
              try { fs.copyFileSync(fastPlayablePath, r720Path); } catch {}
            }

            renditionsMetadata.push({
              resolution: '720p',
              bitrate: 2500000,
              width: targetW || 1280,
              height: targetH || 720,
              url: `/storage/${movieId}/720p/stream.mp4`,
            });

            // Generate initial progressive DASH manifest immediately with 720p
            await VideoWorker.generateDashManifest(manifestPath, outputDir, renditionsMetadata, [], true);
          } catch (seedErr: any) {
            console.warn('[VideoWorker] Note on first-playable 720p manifest seeding:', seedErr.message);
          }

          await MovieRepository.updateProgressDetailed(movieId, {
            status: 'playable',
            stage: 'adaptive_processing',
            playableUrl: fastPlayableUrl,
            manifestUrl: fs.existsSync(manifestPath) ? `/storage/${movieId}/manifest.mpd` : undefined,
            renditionsJson: JSON.stringify(renditionsMetadata),
            firstPlayableEta: 'Watch-ready now',
            fullDashEta: 'Preparing background ABR...',
            progress: 35,
          });
          console.log(`[VideoWorker] First playable representation ready for ${movieId}: ${fastPlayableUrl}! Start Watching enabled.`);
        }
      } else {
        // Native browser-compatible video (MP4/WebM with H.264/AAC)
        const movieRecord = await MovieRepository.findById(movieId);
        if (movieRecord) {
          await MovieRepository.updateProgressDetailed(movieId, {
            status: 'playable',
            stage: 'adaptive_processing',
            playableUrl: movieRecord.video_url,
            firstPlayableEta: 'Watch-ready now',
            fullDashEta: 'Preparing background ABR...',
            progress: 25,
          });
        }
        console.log(`[VideoWorker] Native browser-compatible video ready immediately for ${movieId}`);
      }

      // 8. Generate DASH Video Renditions with Progressive Priority
      console.log(`[WORKER] ffmpeg started for DASH renditions of movie ${movieId}`);

      // Progressive Priority: 480p (buffer defense) -> 360p (emergency defense) -> 1080p (FHD upgrade) -> 720p (if needed)
      const PRIORITY_ORDER: Record<string, number> = {
        '480p': 1,
        '360p': 2,
        '1080p': 3,
        '720p': 4,
      };

      const remainingLadder = [...activeLadder]
        .filter((r) => !renditionsMetadata.some((m) => m.resolution === r.resolution))
        .sort((a, b) => (PRIORITY_ORDER[a.resolution] || 99) - (PRIORITY_ORDER[b.resolution] || 99));

      const totalSteps = Math.max(1, remainingLadder.length);
      const dashTracker = new EtaTracker(movieId, totalDurationSec * totalSteps, 'adaptive_processing', 1);

      await MovieRepository.updateProgressDetailed(movieId, {
        status: 'playable',
        stage: 'adaptive_processing',
        progress: 40,
        manifestUrl: fs.existsSync(manifestPath) ? `/storage/${movieId}/manifest.mpd` : undefined,
        renditionsJson: JSON.stringify(renditionsMetadata),
        fullDashEta: 'Preparing background ABR...',
      });

      if (remainingLadder.length === 0) {
        console.log(`[VideoWorker] All video renditions already seeded for movie ${movieId}`);
      } else if (remainingLadder.length === 1 && analysis.canRemuxVideoDirectly && analysis.isBrowserCompatibleVideo) {
        console.log(`[VideoWorker] Fast-path stream-copy DASH packaging for single-rendition movie ${movieId}...`);
        const rend = remainingLadder[0];
        const rendDir = path.join(outputDir, rend.resolution);
        if (!fs.existsSync(rendDir)) fs.mkdirSync(rendDir, { recursive: true });
        const rendMp4Path = path.join(rendDir, 'stream.mp4');

        const remuxCmd = `${ffmpegCmd} -y -i "${inputFilePath}" -map 0:v:0 -map 0:a:0 -c copy -movflags +faststart -progress pipe:1 "${rendMp4Path}"`;
        await this.execJob(movieId, remuxCmd, { cwd: outputDir }, (sec, spd) => dashTracker.update(sec, spd));

        renditionsMetadata.push({
          resolution: rend.resolution,
          bitrate: rend.bitrateNumeric,
          width: rend.width,
          height: rend.height,
          url: `/storage/${movieId}/${rend.resolution}/stream.mp4`,
        });

        await VideoWorker.generateDashManifest(manifestPath, outputDir, renditionsMetadata, preservedAudioTracks, true);
        await MovieRepository.updateProgressDetailed(movieId, {
          progress: 90,
          stage: 'adaptive_processing',
          manifestUrl: `/storage/${movieId}/manifest.mpd`,
          renditionsJson: JSON.stringify(renditionsMetadata),
        });
      } else {
        for (let i = 0; i < remainingLadder.length; i++) {
          if (abortController.signal.aborted) return;
          const rend = remainingLadder[i];
          const rendDir = path.join(outputDir, rend.resolution);
          if (!fs.existsSync(rendDir)) {
            fs.mkdirSync(rendDir, { recursive: true });
          }

          const rendMp4Path = path.join(rendDir, 'stream.mp4');

          // Can we remux the top rendition without re-encoding video?
          const isTopLadder = rend.resolution === '1080p' || rend.resolution === activeLadder[activeLadder.length - 1].resolution;
          const canRemuxTop =
            isTopLadder &&
            analysis.canRemuxVideoDirectly &&
            analysis.isBrowserCompatibleVideo;

          let cmd = '';
          if (canRemuxTop) {
            console.log(`[VideoWorker] Remuxing top rendition ${rend.resolution} without re-encoding...`);
            cmd = `${ffmpegCmd} -y -i "${inputFilePath}" -map 0:v:0 -map 0:a:0 -c:v copy -c:a aac -b:a 128k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${rendMp4Path}"`;
          } else {
            console.log(`[VideoWorker] Transcoding rendition ${rend.resolution} (H.264 yuv420p)...`);
            cmd = `${ffmpegCmd} -y -i "${inputFilePath}" -map 0:v:0 -map 0:a:0 -vf "scale=${rend.width}:${rend.height}" -b:v ${rend.bitrate} -c:v libx264 -pix_fmt yuv420p -preset ultrafast -c:a aac -b:a 128k -ar 44100 -ac 2 -movflags +faststart -progress pipe:1 "${rendMp4Path}"`;
          }

          await this.execJob(movieId, cmd, { cwd: outputDir }, (sec, spd) => dashTracker.update(i * totalDurationSec + sec, spd));

          renditionsMetadata.push({
            resolution: rend.resolution,
            bitrate: rend.bitrateNumeric,
            width: rend.width,
            height: rend.height,
            url: `/storage/${movieId}/${rend.resolution}/stream.mp4`,
          });

          // PROGRESSIVELY update the DASH manifest after each rendition!
          await VideoWorker.generateDashManifest(manifestPath, outputDir, renditionsMetadata, preservedAudioTracks, true);

          const progressPercent = Math.round(35 + ((i + 1) / totalSteps) * 55);
          await MovieRepository.updateProgressDetailed(movieId, {
            progress: progressPercent,
            stage: 'adaptive_processing',
            manifestUrl: `/storage/${movieId}/manifest.mpd`,
            renditionsJson: JSON.stringify(renditionsMetadata),
          });
          console.log(`[VideoWorker] Progressive rendition ${rend.resolution} ready for ${movieId}. Manifest updated.`);
        }
      }

      if (abortController.signal.aborted) return;

      // Extract & Preserve Multiple Audio Tracks for DASH if present
      if (analysis.audioStreams.length > 1 && preservedAudioTracks.length === 0) {
        for (let aIdx = 0; aIdx < analysis.audioStreams.length; aIdx++) {
          const aStream = analysis.audioStreams[aIdx];
          const lang = aStream.language || (aIdx === 0 ? 'en' : `track${aIdx + 1}`);
          const trackId = `${aIdx + 1}`;
          const audioFileName = `audio_${trackId}_${lang}.mp4`;
          const audioFilePath = path.join(outputDir, audioFileName);

          if (fs.existsSync(audioFilePath) && fs.statSync(audioFilePath).size > 0) {
            preservedAudioTracks.push({
              id: trackId,
              label: aStream.title || (lang === 'en' ? 'English' : lang === 'hi' ? 'Hindi' : lang.toUpperCase()),
              language: lang,
              url: audioFileName,
              default: aIdx === 0,
              codec: 'mp4a.40.2',
            });
            continue;
          }

          console.log(`[VideoWorker] Extracting audio track #${trackId} (${lang}) to ${audioFileName}...`);
          const extractCmd = `${ffmpegCmd} -y -i "${inputFilePath}" -map 0:${aStream.index} -c:a aac -b:a 128k -vn -movflags +faststart "${audioFilePath}"`;
          try {
            await this.execJob(movieId, extractCmd, { cwd: outputDir });
            if (fs.existsSync(audioFilePath) && fs.statSync(audioFilePath).size > 0) {
              preservedAudioTracks.push({
                id: trackId,
                label: aStream.title || (lang === 'en' ? 'English' : lang === 'hi' ? 'Hindi' : lang.toUpperCase()),
                language: lang,
                url: audioFileName,
                default: aIdx === 0,
                codec: 'mp4a.40.2',
              });
            }
          } catch (aErr: any) {
            console.warn(`[VideoWorker] Failed to extract audio track #${trackId}:`, aErr.message);
          }
        }

        if (preservedAudioTracks.length > 0) {
          const clientAudioTracks = preservedAudioTracks.map((t) => ({
            id: t.id,
            label: t.label,
            language: t.language,
            default: t.default,
          }));
          await MovieRepository.updateAudioTracks(movieId, JSON.stringify(clientAudioTracks));
          // Update manifest with preserved audio tracks
          await VideoWorker.generateDashManifest(manifestPath, outputDir, renditionsMetadata, preservedAudioTracks, true);
        }
      }

      // 8. Generate Final Canonical MPEG-DASH Manifest with Video + Preserved Audio Tracks
      await VideoWorker.generateDashManifest(manifestPath, outputDir, renditionsMetadata, preservedAudioTracks, true);
      console.log(`[WORKER] DASH generation completed for movie ${movieId}`);

      // 9. Validate Processing Output
      const isValid = this.validateProcessingOutput(manifestPath, outputDir, renditionsMetadata);

      if (isValid) {
        const manifestUrl = `/storage/${movieId}/manifest.mpd`;
        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'ready_adaptive',
          stage: 'ready_adaptive',
          progress: 100,
          manifestUrl,
          renditionsJson: JSON.stringify(renditionsMetadata),
          fullDashEta: '✓ Auto quality ready',
        });

        if (preservedAudioTracks.length > 0) {
          // Expose preserved audio tracks in movie metadata
          const clientAudioTracks = preservedAudioTracks.map((t) => ({
            id: t.id,
            label: t.label,
            language: t.language,
            default: t.default,
          }));
          await MovieRepository.updateAudioTracks(movieId, JSON.stringify(clientAudioTracks));
        }

        console.log(`[WORKER] movie ready: ${movieId} -> ready_adaptive`);

        if (StorageService.isS3Configured()) {
          try {
            console.log(`[WORKER] S3 sync started for movie ${movieId}`);
            // Sync DASH renditions directory to S3
            await StorageService.uploadDirectoryToS3(movieId, outputDir);
            console.log(`[WORKER] S3 sync completed for movie ${movieId}`);
          } catch (s3Err: any) {
            console.error(`[VideoWorker] Failed to sync to Supabase S3:`, s3Err.message);
          }
        }
      } else {
        console.warn(`[VideoWorker] DASH validation failed for ${movieId}.`);
        const currentMovie = await MovieRepository.findById(movieId);
        if (currentMovie?.is_instant_play_ready) {
          await MovieRepository.updateProgressDetailed(movieId, {
            status: 'playable',
            stage: 'playable',
            fullDashEta: 'Adaptive processing failed',
          });
        } else {
          await MovieRepository.updateProgressDetailed(movieId, {
            status: 'processing_failed',
            stage: 'processing_failed',
            progress: 0,
          });
        }
      }
    } catch (err: any) {
      if (abortController.signal.aborted) {
        console.log(`[VideoWorker] Job for ${movieId} was safely cancelled.`);
        return;
      }
      console.error(`[VideoWorker] Job failed for ${movieId}:`, err.message);
      const currentMovie = await MovieRepository.findById(movieId);
      if (currentMovie?.is_instant_play_ready) {
        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'playable',
          stage: 'playable',
          fullDashEta: 'Adaptive processing failed',
        });
      } else {
        await MovieRepository.updateProgressDetailed(movieId, {
          status: 'processing_failed',
          stage: 'processing_failed',
          progress: 0,
        });
      }
    } finally {
      this.activeJobs.delete(movieId);
    }
  }

  /**
   * Processes audio-only media (MP3, WAV, FLAC, OGG, OPUS, AAC, ALAC) into a standardized stream
   * with a lightweight visual canvas so it plays seamlessly in watch rooms.
   */
  private static async processAudioOnly(movieId: string, inputFilePath: string, outputDir: string): Promise<void> {
    const ffmpegCmd = this.getFfmpegCommand();
    const rendDir = path.join(outputDir, '360p');
    if (!fs.existsSync(rendDir)) {
      fs.mkdirSync(rendDir, { recursive: true });
    }

    const rendMp4Path = path.join(rendDir, 'stream.mp4');
    const manifestPath = path.join(outputDir, 'manifest.mpd');

    // Generate lightweight visual black frame with AAC audio stream
    console.log(`[VideoWorker] Normalizing audio-only media for ${movieId}...`);
    const cmd = `${ffmpegCmd} -y -f lavfi -i color=c=black:s=640x360:r=1 -i "${inputFilePath}" -c:v libx264 -tune stillimage -c:a aac -b:a 192k -shortest -pix_fmt yuv420p -movflags +faststart "${rendMp4Path}"`;
    await execPromise(cmd);

    const renditionsMetadata = [
      {
        resolution: '360p',
        bitrate: 600000,
        width: 640,
        height: 360,
        url: `/storage/${movieId}/360p/stream.mp4`,
      },
    ];

    await this.generateDashManifest(manifestPath, outputDir, renditionsMetadata, []);
    const isValid = this.validateProcessingOutput(manifestPath, outputDir, renditionsMetadata);

    if (isValid) {
      if (StorageService.isS3Configured()) {
        try {
          console.log(`[VideoWorker] Syncing audio DASH renditions to Supabase S3 for ${movieId}...`);
          await StorageService.uploadDirectoryToS3(movieId, outputDir);
        } catch (s3Err: any) {
          console.error(`[VideoWorker] Failed to sync audio to Supabase S3:`, s3Err.message);
        }
      }
      const manifestUrl = `/storage/${movieId}/manifest.mpd`;
      await MovieRepository.updateStatus(
        movieId,
        'ready_adaptive',
        100,
        manifestUrl,
        JSON.stringify(renditionsMetadata)
      );
      console.log(`[VideoWorker] Audio media ${movieId} successfully ready_adaptive!`);
    } else {
      await MovieRepository.updateStatus(movieId, 'ready_original_only', 100);
    }
  }

  /**
   * Automatically extracts all embedded subtitle tracks to WebVTT files and registers them.
   */
  private static async extractEmbeddedSubtitles(
    movieId: string,
    inputFilePath: string,
    analysis: MediaAnalysisResult,
    outputDir: string
  ): Promise<void> {
    if (analysis.subtitleStreams.length === 0) return;

    const ffmpegCmd = this.getFfmpegCommand();
    const subtitlesDir = path.join(outputDir, 'subtitles');
    if (!fs.existsSync(subtitlesDir)) {
      fs.mkdirSync(subtitlesDir, { recursive: true });
    }

    const movie = await MovieRepository.findById(movieId);
    let existingSubs: SubtitleTrackData[] = [];
    if (movie?.subtitle_tracks_json) {
      try {
        existingSubs = JSON.parse(movie.subtitle_tracks_json);
      } catch {}
    }

    for (const sub of analysis.subtitleStreams) {
      const lang = sub.language || 'en';
      const filename = `${lang}.vtt`;
      const outVttPath = path.join(subtitlesDir, filename);

      try {
        console.log(`[VideoWorker] Extracting embedded subtitle stream #${sub.index} (${lang}) to WebVTT...`);
        const cmd = `${ffmpegCmd} -y -i "${inputFilePath}" -map 0:${sub.index} -c:s webvtt "${outVttPath}"`;
        await execPromise(cmd);

        if (fs.existsSync(outVttPath) && fs.statSync(outVttPath).size > 0) {
          const track: SubtitleTrackData = {
            id: `sub_${movieId}_${lang}`,
            label: sub.title || (lang === 'en' ? 'English' : lang === 'hi' ? 'Hindi' : lang.toUpperCase()),
            language: lang,
            src: `/storage/${movieId}/subtitles/${filename}`,
            kind: 'subtitles',
            default: lang === 'en',
          };

          existingSubs = existingSubs.filter((s) => s.language !== track.language);
          existingSubs.push(track);
        }
      } catch (subErr: any) {
        console.warn(`[VideoWorker] Failed to extract subtitle stream #${sub.index}:`, subErr.message);
      }
    }

    if (existingSubs.length > 0) {
      await MovieRepository.updateSubtitles(movieId, JSON.stringify(existingSubs));
    }
  }

  public static async generateDashManifest(
    manifestPath: string,
    outputDir: string,
    renditions: any[],
    audioTracks: any[] = [],
    forceOverwrite: boolean = false
  ): Promise<void> {
    if (!forceOverwrite && fs.existsSync(manifestPath) && fs.statSync(manifestPath).size > 0) {
      return;
    }
    const ffmpegCmd = this.getFfmpegCommand();
    const inputArgs: string[] = [];
    const mapArgs: string[] = [];
    let streamIdx = 0;

    for (let i = 0; i < renditions.length; i++) {
      const r = renditions[i];
      const videoPath = path.join(outputDir, r.resolution, 'stream.mp4');
      if (fs.existsSync(videoPath)) {
        inputArgs.push(`-i "${videoPath}"`);
        mapArgs.push(`-map ${streamIdx}:v:0`);
        streamIdx++;
      }
    }

    const audioAdaptationSets: string[] = [];
    if (audioTracks.length > 0) {
      for (let j = 0; j < audioTracks.length; j++) {
        const a = audioTracks[j];
        const audioPath = path.join(outputDir, a.url || `audio_${a.id || j + 1}_${a.language || 'en'}.mp4`);
        if (fs.existsSync(audioPath)) {
          inputArgs.push(`-i "${audioPath}"`);
          mapArgs.push(`-map ${streamIdx}:a:0`);
          audioAdaptationSets.push(`id=${j + 1},streams=a:${j}`);
          streamIdx++;
        }
      }
    } else if (inputArgs.length > 0) {
      mapArgs.push(`-map 0:a:0?`);
      audioAdaptationSets.push(`id=1,streams=a`);
    }

    if (inputArgs.length > 0) {
      const adaptationSetsStr = `id=0,streams=v ${audioAdaptationSets.join(' ')}`.trim();
      const cmd = `${ffmpegCmd} -y ${inputArgs.join(' ')} ${mapArgs.join(' ')} -c copy -f dash -seg_duration 4 -use_template 1 -use_timeline 1 -init_seg_name init-$RepresentationID$.m4s -media_seg_name chunk-$RepresentationID$-$Number%05d$.m4s -adaptation_sets "${adaptationSetsStr}" "manifest.mpd"`;

      try {
        await execPromise(cmd, { cwd: outputDir });
        if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).size > 0) {
          return;
        }
      } catch (err: any) {
        console.warn(`[VideoWorker] FFmpeg DASH muxer warning:`, err.message);
      }
    }

    // Fallback manifest generation if FFmpeg DASH muxing is not applicable or for unit tests
    this.writeFallbackDashManifest(manifestPath, renditions, audioTracks);
  }

  private static writeFallbackDashManifest(
    manifestPath: string,
    renditions: any[],
    audioTracks: any[] = []
  ): void {
    const videoContent = renditions
      .map(
        (r, idx) => `
    <AdaptationSet id="${idx}" contentType="video" mimeType="video/mp4" codecs="avc1.42c01e" width="${r.width || 640}" height="${r.height || 360}" subsegmentAlignment="true">
      <Representation id="${r.resolution}" bandwidth="${r.bitrate || 600000}">
        <BaseURL>${r.resolution}/stream.mp4</BaseURL>
      </Representation>
    </AdaptationSet>`
      )
      .join('');

    const audioContent = audioTracks
      .map(
        (a, idx) => `
    <AdaptationSet id="audio_${a.id || idx}" contentType="audio" mimeType="audio/mp4" codecs="${a.codec || 'mp4a.40.2'}" lang="${a.language || 'en'}" subsegmentAlignment="true">
      <Representation id="audio_${a.id || idx}_rep" bandwidth="128000" audioSamplingRate="44100">
        <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/>
        <BaseURL>${a.url || `audio_${a.language || 'en'}.mp4`}</BaseURL>
      </Representation>
    </AdaptationSet>`
      )
      .join('');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" minBufferTime="PT2.0S">
  <Period>
    ${videoContent}
    ${audioContent}
  </Period>
</MPD>`;

    fs.writeFileSync(manifestPath, xml, 'utf-8');
  }

  public static validateProcessingOutput(manifestPath: string, outputDir: string, renditions: any[]): boolean {
    if (!fs.existsSync(manifestPath) || fs.statSync(manifestPath).size === 0) {
      return false;
    }
    try {
      const content = fs.readFileSync(manifestPath, 'utf-8');
      if (!content.includes('<MPD') || !content.includes('</MPD>')) {
        return false;
      }
    } catch {
      return false;
    }

    for (const r of renditions) {
      const p = path.join(outputDir, r.resolution, 'stream.mp4');
      if (fs.existsSync(p) && fs.statSync(p).size > 0) {
        continue;
      }
      try {
        const files = fs.readdirSync(outputDir);
        if (files.some((f) => f.startsWith('init') || f.startsWith('chunk'))) {
          continue;
        }
      } catch {}
      return false;
    }
    return true;
  }

  private static ensureNvidiaDllAvailable(ffmpegCmd: string): void {
    try {
      const match = ffmpegCmd.match(/"([^"]+)"/) || [null, ffmpegCmd];
      const ffmpegBinPath = match[1] || ffmpegCmd;
      if (fs.existsSync(ffmpegBinPath)) {
        const binDir = path.dirname(ffmpegBinPath);
        const targetDll = path.join(binDir, 'nvEncodeAPI64.dll');
        if (!fs.existsSync(targetDll)) {
          const driverStoreBase = 'C:\\Windows\\System32\\DriverStore\\FileRepository';
          if (fs.existsSync(driverStoreBase)) {
            const dirs = fs.readdirSync(driverStoreBase);
            for (const d of dirs) {
              if (d.startsWith('nv')) {
                const candidate = path.join(driverStoreBase, d, 'nvEncodeAPI64.dll');
                if (fs.existsSync(candidate)) {
                  fs.copyFileSync(candidate, targetDll);
                  console.log(`[VideoWorker] Linked NVIDIA encoder runtime DLL beside FFmpeg binary: ${targetDll}`);
                  break;
                }
              }
            }
          }
        }
      }
    } catch (e: any) {
      console.warn('[VideoWorker] Note on NVIDIA encoder runtime check:', e.message);
    }
  }

  private static cachedEncoder: { encoder: string; extraArgs: string } | null = null;

  public static async detectBestH264Encoder(): Promise<{ encoder: string; extraArgs: string }> {
    if (this.cachedEncoder) return this.cachedEncoder;

    const ffmpegCmd = this.getFfmpegCommand();
    this.ensureNvidiaDllAvailable(ffmpegCmd);

    const candidateEncoders = [
      { encoder: 'h264_nvenc', extraArgs: '-preset p1 -cq 24' },
      { encoder: 'h264_qsv', extraArgs: '-global_quality 24' },
      { encoder: 'h264_mf', extraArgs: '-b:v 3500k' },
      { encoder: 'h264_amf', extraArgs: '-quality speed -b:v 3500k' },
    ];

    for (const cand of candidateEncoders) {
      try {
        const testCmd = `${ffmpegCmd} -f lavfi -i testsrc=duration=0.2:size=320x240:rate=30 -c:v ${cand.encoder} ${cand.extraArgs} -f null -`;
        await execPromise(testCmd);
        console.log(`[VideoWorker] Hardware H.264 encoder verified: ${cand.encoder}`);
        this.cachedEncoder = cand;
        return cand;
      } catch {
        // Continue to next hardware candidate
      }
    }

    console.log('[VideoWorker] Hardware encoders unavailable, using universal fallback: libx264 ultrafast');
    const fallback = { encoder: 'libx264', extraArgs: '-preset ultrafast -crf 24' };
    this.cachedEncoder = fallback;
    return fallback;
  }
}

