import { exec } from 'child_process';
import util from 'util';
import fs from 'fs';
import path from 'path';

const execPromise = util.promisify(exec);

export interface VideoStreamMeta {
  index: number;
  codec: string;
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
  pixFmt?: string;
}

export interface AudioStreamMeta {
  index: number;
  codec: string;
  channels: number;
  sampleRate: number;
  bitrate?: number;
  language: string;
  title?: string;
}

export interface SubtitleStreamMeta {
  index: number;
  codec: string;
  language: string;
  title?: string;
}

export interface MediaAnalysisResult {
  container: string;
  duration: number;
  bitrate: number;
  videoStreams: VideoStreamMeta[];
  audioStreams: AudioStreamMeta[];
  subtitleStreams: SubtitleStreamMeta[];
  isAudioOnly: boolean;
  isBrowserCompatibleVideo: boolean;
  isBrowserCompatibleAudio: boolean;
  canRemuxVideoDirectly: boolean;
  needsTranscoding: boolean;
  isOriginalPlayable: boolean;
}

export class MediaAnalyzer {
  public static getFfmpegCommand(): string {
    if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
      return `"${process.env.FFMPEG_PATH}"`;
    }
    const imageioFfmpeg =
      'C:\\Users\\Krishna\\AppData\\Local\\Programs\\Python\\Python310\\lib\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v7.1.exe';
    if (fs.existsSync(imageioFfmpeg)) {
      return `"${imageioFfmpeg}"`;
    }
    return 'ffmpeg';
  }

  public static getFfprobeCommand(): string | null {
    if (process.env.FFPROBE_PATH && fs.existsSync(process.env.FFPROBE_PATH)) {
      return `"${process.env.FFPROBE_PATH}"`;
    }
    return null;
  }

  /**
   * Performs deep media inspection of any video or audio container via FFprobe or FFmpeg stderr analysis.
   */
  public static async analyze(filePath: string): Promise<MediaAnalysisResult> {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Media file not found: ${filePath}`);
    }

    const ffprobeCmd = this.getFfprobeCommand();
    if (ffprobeCmd) {
      try {
        return await this.analyzeWithFfprobe(ffprobeCmd, filePath);
      } catch (err: any) {
        console.warn('[MediaAnalyzer] FFprobe JSON inspection failed, falling back to FFmpeg parser:', err.message);
      }
    }

    return await this.analyzeWithFfmpeg(filePath);
  }

  /**
   * Analyzes media using FFmpeg -i output (robust cross-platform fallback that requires no extra binaries).
   */
  private static async analyzeWithFfmpeg(filePath: string): Promise<MediaAnalysisResult> {
    const ffmpegCmd = this.getFfmpegCommand();
    let output = '';

    try {
      // FFmpeg returns exit code 1 when no output file is provided to -i, but outputs full media inspection on stderr
      await execPromise(`${ffmpegCmd} -hide_banner -i "${filePath}"`, { timeout: 15000 });
    } catch (err: any) {
      if (err.killed || err.signal === 'SIGTERM') {
        throw new Error(`Media inspection timed out after 15 seconds for file: ${path.basename(filePath)}`);
      }
      output = (err.stderr || '') + (err.stdout || '');
    }

    if (!output || (!output.includes('Input #0') && !output.includes('Duration:'))) {
      throw new Error('Invalid or unreadable media file: FFmpeg could not detect any valid media streams.');
    }

    // Parse Container Format: e.g. "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '...':" or "Input #0, matroska,webm, from '...':"
    const containerMatch = output.match(/Input #0,\s*([^,]+)/i);
    const container = containerMatch ? containerMatch[1].trim().toLowerCase() : path.extname(filePath).replace('.', '').toLowerCase();

    // Parse Duration & Bitrate: e.g. "Duration: 00:01:23.45, start: 0.000000, bitrate: 1234 kb/s"
    let duration = 0;
    const durationMatch = output.match(/Duration:\s*(\d+):(\d+):([\d.]+)/i);
    if (durationMatch) {
      const hours = parseInt(durationMatch[1], 10);
      const mins = parseInt(durationMatch[2], 10);
      const secs = parseFloat(durationMatch[3]);
      duration = hours * 3600 + mins * 60 + secs;
    }

    let bitrate = 0;
    const bitrateMatch = output.match(/bitrate:\s*(\d+)\s*kb\/s/i);
    if (bitrateMatch) {
      bitrate = parseInt(bitrateMatch[1], 10) * 1000;
    }

    const videoStreams: VideoStreamMeta[] = [];
    const audioStreams: AudioStreamMeta[] = [];
    const subtitleStreams: SubtitleStreamMeta[] = [];

    // Stream lines pattern: "Stream #0:0[0x1](eng): Video: h264 ..." or "Stream #0:1(hin): Audio: aac ..."
    const streamBlocks = output.split(/Stream #0:/);

    for (let i = 1; i < streamBlocks.length; i++) {
      const block = streamBlocks[i];
      const headerLine = block.split('\n')[0];

      // Extract stream index: e.g. "0[0x1]" or "1"
      const idxMatch = headerLine.match(/^(\d+)/);
      const streamIndex = idxMatch ? parseInt(idxMatch[1], 10) : i - 1;

      // Extract language tag in parentheses if present: e.g. "(hin):" or "(eng):"
      const langMatch = headerLine.match(/\(([a-zA-Z0-9_-]{2,4})\):/);
      let language = langMatch ? langMatch[1].toLowerCase() : 'und';
      if (language === 'und') {
        // Fallback check metadata tags in block
        const metaLangMatch = block.match(/Metadata:[\s\S]*?language\s*:\s*([a-zA-Z0-9_-]{2,4})/i);
        if (metaLangMatch) {
          language = metaLangMatch[1].toLowerCase();
        }
      }

      // Check Title tag
      const titleMatch = block.match(/Metadata:[\s\S]*?title\s*:\s*([^\r\n]+)/i);
      const title = titleMatch ? titleMatch[1].trim() : undefined;

      if (headerLine.includes('Video:')) {
        // Parse Video: codec, pix_fmt, resolution, fps, bitrate
        const videoPart = headerLine.substring(headerLine.indexOf('Video:') + 6);
        const parts = videoPart.split(',').map((p) => p.trim());
        const codecRaw = parts[0] ? parts[0].split(' ')[0].toLowerCase() : 'unknown';

        // Find resolution e.g. "1920x1080" or "1280x720"
        let width = 1280;
        let height = 720;
        const resMatch = videoPart.match(/(\d{3,5})x(\d{3,5})/);
        if (resMatch) {
          width = parseInt(resMatch[1], 10);
          height = parseInt(resMatch[2], 10);
        }

        // Find fps e.g. "24 fps" or "29.97 fps"
        let fps = 24;
        const fpsMatch = videoPart.match(/([\d.]+)\s*fps/i);
        if (fpsMatch) {
          fps = parseFloat(fpsMatch[1]);
        }

        videoStreams.push({
          index: streamIndex,
          codec: codecRaw,
          width,
          height,
          fps,
          bitrate: bitrate > 0 ? bitrate : undefined,
        });
      } else if (headerLine.includes('Audio:')) {
        // Parse Audio: codec, sample rate, channels, bitrate
        const audioPart = headerLine.substring(headerLine.indexOf('Audio:') + 6);
        const parts = audioPart.split(',').map((p) => p.trim());
        const codecRaw = parts[0] ? parts[0].split(' ')[0].toLowerCase() : 'unknown';

        let sampleRate = 44100;
        const srMatch = audioPart.match(/(\d{4,6})\s*Hz/i);
        if (srMatch) {
          sampleRate = parseInt(srMatch[1], 10);
        }

        let channels = 2;
        if (audioPart.includes('mono')) channels = 1;
        else if (audioPart.includes('stereo')) channels = 2;
        else if (audioPart.includes('5.1')) channels = 6;
        else if (audioPart.includes('7.1')) channels = 8;

        audioStreams.push({
          index: streamIndex,
          codec: codecRaw,
          channels,
          sampleRate,
          language: language === 'und' && audioStreams.length === 0 ? 'en' : language,
          title,
        });
      } else if (headerLine.includes('Subtitle:')) {
        const subPart = headerLine.substring(headerLine.indexOf('Subtitle:') + 9);
        const codecRaw = subPart.split(',')[0].trim().split(' ')[0].toLowerCase();

        subtitleStreams.push({
          index: streamIndex,
          codec: codecRaw,
          language: language === 'und' ? 'en' : language,
          title,
        });
      }
    }

    const isAudioOnly = videoStreams.length === 0 && audioStreams.length > 0;

    // Codec compatibility evaluation
    const primaryVideoCodec = videoStreams[0]?.codec || '';
    const isH264 = primaryVideoCodec.includes('h264') || primaryVideoCodec.includes('avc');
    const isBrowserCompatibleVideo = isH264 || primaryVideoCodec.includes('vp8') || primaryVideoCodec.includes('vp9');

    const primaryAudioCodec = audioStreams[0]?.codec || '';
    const isAacOrMp3 = primaryAudioCodec.includes('aac') || primaryAudioCodec.includes('mp3');
    const isBrowserCompatibleAudio = isAacOrMp3 || primaryAudioCodec.includes('opus');

    // Can we remux directly without re-encoding video?
    // Only if source video is already H.264
    const canRemuxVideoDirectly = isH264;
    const needsTranscoding = !isH264 || !isAacOrMp3;

    const baseResult: Omit<MediaAnalysisResult, 'isOriginalPlayable'> = {
      container,
      duration,
      bitrate,
      videoStreams,
      audioStreams,
      subtitleStreams,
      isAudioOnly,
      isBrowserCompatibleVideo,
      isBrowserCompatibleAudio,
      canRemuxVideoDirectly,
      needsTranscoding,
    };

    const isOriginalPlayable = this.isBrowserPlayableDirectly(baseResult as MediaAnalysisResult, filePath);

    return {
      ...baseResult,
      isOriginalPlayable,
    };
  }

  /**
   * Analyzes media using FFprobe JSON output when FFprobe is available.
   */
  private static async analyzeWithFfprobe(ffprobeCmd: string, filePath: string): Promise<MediaAnalysisResult> {
    const cmd = `${ffprobeCmd} -v quiet -print_format json -show_format -show_streams "${filePath}"`;
    const { stdout } = await execPromise(cmd, { timeout: 15000 });
    const data = JSON.parse(stdout);

    const format = data.format || {};
    const streams = data.streams || [];

    const container = (format.format_name || '').toLowerCase();
    const duration = parseFloat(format.duration || '0');
    const bitrate = parseInt(format.bit_rate || '0', 10);

    const videoStreams: VideoStreamMeta[] = [];
    const audioStreams: AudioStreamMeta[] = [];
    const subtitleStreams: SubtitleStreamMeta[] = [];

    for (const s of streams) {
      const idx = s.index;
      const codec = (s.codec_name || '').toLowerCase();
      const tags = s.tags || {};
      const language = (tags.language || 'und').toLowerCase();
      const title = tags.title;

      if (s.codec_type === 'video') {
        const width = s.width || 1280;
        const height = s.height || 720;
        let fps = 24;
        if (s.r_frame_rate && s.r_frame_rate.includes('/')) {
          const [num, den] = s.r_frame_rate.split('/').map(Number);
          if (den > 0) fps = Math.round((num / den) * 100) / 100;
        }

        videoStreams.push({
          index: idx,
          codec,
          width,
          height,
          fps,
          bitrate: s.bit_rate ? parseInt(s.bit_rate, 10) : undefined,
          pixFmt: s.pix_fmt,
        });
      } else if (s.codec_type === 'audio') {
        audioStreams.push({
          index: idx,
          codec,
          channels: s.channels || 2,
          sampleRate: parseInt(s.sample_rate || '44100', 10),
          bitrate: s.bit_rate ? parseInt(s.bit_rate, 10) : undefined,
          language: language === 'und' && audioStreams.length === 0 ? 'en' : language,
          title,
        });
      } else if (s.codec_type === 'subtitle') {
        subtitleStreams.push({
          index: idx,
          codec,
          language: language === 'und' ? 'en' : language,
          title,
        });
      }
    }

    const isAudioOnly = videoStreams.length === 0 && audioStreams.length > 0;
    const primaryVideoCodec = videoStreams[0]?.codec || '';
    const isH264 = primaryVideoCodec.includes('h264') || primaryVideoCodec.includes('avc');
    const isBrowserCompatibleVideo = isH264 || primaryVideoCodec.includes('vp8') || primaryVideoCodec.includes('vp9');

    const primaryAudioCodec = audioStreams[0]?.codec || '';
    const isAacOrMp3 = primaryAudioCodec.includes('aac') || primaryAudioCodec.includes('mp3');
    const isBrowserCompatibleAudio = isAacOrMp3 || primaryAudioCodec.includes('opus');

    const canRemuxVideoDirectly = isH264;
    const needsTranscoding = !isH264 || !isAacOrMp3;

    const baseResult: Omit<MediaAnalysisResult, 'isOriginalPlayable'> = {
      container,
      duration,
      bitrate,
      videoStreams,
      audioStreams,
      subtitleStreams,
      isAudioOnly,
      isBrowserCompatibleVideo,
      isBrowserCompatibleAudio,
      canRemuxVideoDirectly,
      needsTranscoding,
    };

    const isOriginalPlayable = this.isBrowserPlayableDirectly(baseResult as MediaAnalysisResult, filePath);

    return {
      ...baseResult,
      isOriginalPlayable,
    };
  }

  /**
   * Determines if the original media can be played natively by standard browsers
   * using HTML5 <video src="..."> with HTTP Range requests, before adaptive DASH transcoding.
   */
  public static isBrowserPlayableDirectly(
    analysis: Pick<MediaAnalysisResult, 'isAudioOnly' | 'videoStreams' | 'audioStreams' | 'container'>,
    filePath: string
  ): boolean {
    if (analysis.isAudioOnly) return false;
    if (!analysis.videoStreams || analysis.videoStreams.length === 0) return false;

    const ext = path.extname(filePath).toLowerCase().replace('.', '');
    const container = (analysis.container || '').toLowerCase();

    // Browser-compatible container formats for native HTML5 video
    const isCompatibleContainer =
      ['mp4', 'mov', 'm4v', 'webm'].includes(ext) ||
      container.includes('mp4') ||
      container.includes('mov') ||
      container.includes('webm');

    // Reject formats requiring transcoding/remuxing before browser playback
    const isUnsupportedContainer =
      ['mkv', 'avi', 'wmv', 'flv', 'ts', 'vob', 'rmvb'].includes(ext) ||
      (container.includes('matroska') && !container.includes('webm')) ||
      container.includes('avi') ||
      container.includes('flv');

    if (!isCompatibleContainer || isUnsupportedContainer) {
      return false;
    }

    // Video codec check: H.264/AVC (or VP8/VP9 in WebM)
    const primaryVideo = analysis.videoStreams[0];
    const videoCodec = (primaryVideo?.codec || '').toLowerCase();
    const isH264 = videoCodec.includes('h264') || videoCodec.includes('avc');
    const isVp8Vp9 =
      (videoCodec.includes('vp8') || videoCodec.includes('vp9')) &&
      (ext === 'webm' || container.includes('webm'));

    if (!isH264 && !isVp8Vp9) {
      return false;
    }

    // Audio codec check: AAC, MP3, Opus (or silent video without audio streams)
    if (analysis.audioStreams && analysis.audioStreams.length > 0) {
      const primaryAudio = analysis.audioStreams[0];
      const audioCodec = (primaryAudio?.codec || '').toLowerCase();
      const isBrowserAudio =
        audioCodec.includes('aac') ||
        audioCodec.includes('mp3') ||
        (audioCodec.includes('opus') && (ext === 'webm' || container.includes('webm')));

      if (!isBrowserAudio) {
        return false;
      }
    }

    return true;
  }
}
