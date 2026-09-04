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
}
