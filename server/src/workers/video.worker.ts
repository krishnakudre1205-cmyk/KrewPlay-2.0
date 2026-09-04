import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs';
import { MovieRepository } from '../repositories/movie.repository.js';

const execPromise = util.promisify(exec);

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
  public static getFfmpegCommand(): string {
    if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
      return `"${process.env.FFMPEG_PATH}"`;
    }
    const imageioFfmpeg = 'C:\\Users\\Krishna\\AppData\\Local\\Programs\\Python\\Python310\\lib\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v7.1.exe';
    if (fs.existsSync(imageioFfmpeg)) {
      return `"${imageioFfmpeg}"`;
    }
    return 'ffmpeg';
  }

  static async processVideoJob(movieId: string, inputFilePath: string): Promise<void> {
    console.log(`[VideoWorker] Starting processing job for movie ID: ${movieId}`);
    await MovieRepository.updateStatus(movieId, 'processing', 10);

    try {
      // 1. Check if FFmpeg CLI is installed on backend server
      let hasFfmpeg = true;
      const ffmpegCmd = this.getFfmpegCommand();
      try {
        await execPromise(`${ffmpegCmd} -version`);
      } catch {
        hasFfmpeg = false;
      }

      if (!hasFfmpeg) {
        console.warn(`[VideoWorker] FFmpeg CLI not available on server. Setting status to ready_original_only`);
        await MovieRepository.updateStatus(movieId, 'ready_original_only', 100);
        return;
      }

      // 2. Inspect video dimensions via ffprobe / ffmpeg
      const sourceHeight = await this.inspectSourceHeight(inputFilePath);
      console.log(`[VideoWorker] Inspected source video height: ${sourceHeight}p`);

      // 3. Calculate legal representation ladder (STRICT NO-UPSCALING RULE)
      const legalLadder = MASTER_LADDER.filter((r) => r.height <= sourceHeight);
      const activeLadder = legalLadder.length > 0 ? legalLadder : [MASTER_LADDER[0]];

      const outputDir = path.join(path.dirname(inputFilePath), movieId);
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      const manifestPath = path.join(outputDir, 'manifest.mpd');
      const renditionsMetadata: any[] = [];

      // 4. Generate DASH fMP4 segments and manifest via FFmpeg CLI
      for (let i = 0; i < activeLadder.length; i++) {
        const rend = activeLadder[i];
        const rendDir = path.join(outputDir, rend.resolution);
        if (!fs.existsSync(rendDir)) {
          fs.mkdirSync(rendDir, { recursive: true });
        }

        const rendMp4Path = path.join(rendDir, 'stream.mp4');
        const cmd = `ffmpeg -y -i "${inputFilePath}" -vf "scale=${rend.width}:${rend.height}" -b:v ${rend.bitrate} -c:v libx264 -preset ultrafast -c:a aac -b:a 128k -movflags +faststart "${rendMp4Path}"`;
        
        console.log(`[VideoWorker] Transcoding ${rend.resolution}...`);
        await execPromise(cmd);

        const progressPercent = Math.round(20 + ((i + 1) / activeLadder.length) * 70);
        await MovieRepository.updateStatus(movieId, 'processing', progressPercent);

        renditionsMetadata.push({
          resolution: rend.resolution,
          bitrate: rend.bitrateNumeric,
          width: rend.width,
          height: rend.height,
          url: `/storage/${movieId}/${rend.resolution}/stream.mp4`,
        });
      }

      // 5. Generate canonical MPEG-DASH manifest
      this.generateDashManifest(manifestPath, renditionsMetadata);

      // 6. Perform Processing Validation
      const isValid = this.validateProcessingOutput(manifestPath, outputDir, renditionsMetadata);

      if (isValid) {
        const manifestUrl = `/storage/${movieId}/manifest.mpd`;
        await MovieRepository.updateStatus(
          movieId,
          'ready_adaptive',
          100,
          manifestUrl,
          JSON.stringify(renditionsMetadata)
        );
        console.log(`[VideoWorker] Movie ${movieId} successfully ready_adaptive!`);
      } else {
        console.warn(`[VideoWorker] DASH validation failed for ${movieId}. Falling back to ready_original_only`);
        await MovieRepository.updateStatus(movieId, 'ready_original_only', 100);
      }

    } catch (err: any) {
      console.error(`[VideoWorker] Job failed for ${movieId}:`, err.message);
      if (fs.existsSync(inputFilePath)) {
        await MovieRepository.updateStatus(movieId, 'ready_original_only', 100);
      } else {
        await MovieRepository.updateStatus(movieId, 'processing_failed', 0);
      }
    }
  }

  private static async inspectSourceHeight(filePath: string): Promise<number> {
    try {
      const { stdout } = await execPromise(`ffprobe -v error -select_streams v:0 -show_entries stream=height -of default=noprint_wrappers=1:nokey=1 "${filePath}"`);
      const h = parseInt(stdout.trim(), 10);
      return isNaN(h) || h <= 0 ? 720 : h;
    } catch {
      return 720;
    }
  }

  public static generateDashManifest(
    manifestPath: string,
    renditions: any[],
    audioTracks: any[] = []
  ): void {
    const videoContent = renditions
      .map(
        (r, idx) => `
    <AdaptationSet id="${idx}" contentType="video" mimeType="video/mp4" codecs="avc1.42E01E" width="${r.width}" height="${r.height}" subsegmentAlignment="true">
      <Representation id="${r.resolution}" bandwidth="${r.bitrate}">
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
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static">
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
    for (const r of renditions) {
      const p = path.join(outputDir, r.resolution, 'stream.mp4');
      if (!fs.existsSync(p) || fs.statSync(p).size === 0) {
        return false;
      }
    }
    return true;
  }
}
