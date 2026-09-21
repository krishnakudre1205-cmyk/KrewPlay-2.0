import { BaseMovieSource } from './MovieSource';
import { MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

export class RemoteUrlSource extends BaseMovieSource {
  private remoteUrl: string;

  constructor(
    id: string,
    title: string,
    remoteUrl: string,
    renditions: MovieRendition[] = [],
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = []
  ) {
    super(id, title, 'url', subtitles, audioTracks);
    this.remoteUrl = remoteUrl;
    this.renditions = renditions.length > 0 ? renditions : [
      {
        resolution: 'original',
        bitrate: 3500000,
        url: remoteUrl,
      },
    ];
  }

  public getInitialPlayableUrl(): string {
    return this.remoteUrl;
  }

  public static isValidMediaUrl(url: string): boolean {
    if (!url || typeof url !== 'string') return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  public static async checkCorsAndFormat(url: string): Promise<{ ok: boolean; message?: string }> {
    if (!this.isValidMediaUrl(url)) {
      return { ok: false, message: 'Invalid URL scheme. Only HTTP and HTTPS URLs are allowed.' };
    }

    try {
      const response = await fetch(url, { method: 'HEAD' });
      if (!response.ok && response.status !== 405) {
        return { ok: false, message: `URL returned HTTP status ${response.status}` };
      }
      return { ok: true };
    } catch (err: any) {
      // CORS failure or network error
      return {
        ok: false,
        message: 'Unable to reach video URL. Ensure CORS is enabled on the remote server.',
      };
    }
  }

  public static detectMediaType(url: string): 'mp4' | 'webm' | 'hls' | 'dash' | 'audio' | 'generic' {
    const clean = url.split('?')[0].toLowerCase();
    if (clean.endsWith('.mpd')) return 'dash';
    if (clean.endsWith('.m3u8')) return 'hls';
    if (clean.endsWith('.mp4') || clean.endsWith('.m4v') || clean.endsWith('.mov')) return 'mp4';
    if (clean.endsWith('.webm')) return 'webm';
    if (
      clean.endsWith('.mp3') ||
      clean.endsWith('.aac') ||
      clean.endsWith('.wav') ||
      clean.endsWith('.flac') ||
      clean.endsWith('.ogg') ||
      clean.endsWith('.opus') ||
      clean.endsWith('.m4a')
    ) {
      return 'audio';
    }
    return 'generic';
  }
}
