import { BaseMovieSource } from './MovieSource';
import { MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

export class LocalFileSource extends BaseMovieSource {
  private file: File | null = null;
  private objectUrl: string | null = null;

  constructor(
    id: string,
    file?: File | null,
    renditions: MovieRendition[] = [],
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = [],
    fallbackTitle?: string,
    fallbackUrl?: string
  ) {
    const title = file ? file.name.replace(/\.[^/.]+$/, '') : (fallbackTitle || 'Local File');
    super(id, title, 'local', subtitles, audioTracks);
    if (file) {
      this.file = file;
      // Create immediate local object URL for instant 0s playback
      if (typeof window !== 'undefined' && window.URL && typeof window.URL.createObjectURL === 'function') {
        this.objectUrl = URL.createObjectURL(file);
      }
    } else if (fallbackUrl) {
      this.objectUrl = fallbackUrl;
    }

    this.renditions = renditions.length > 0 ? renditions : [
      {
        resolution: 'original',
        bitrate: 5000000,
        url: this.objectUrl || '',
      },
    ];
  }

  public getInitialPlayableUrl(): string {
    return this.objectUrl || '';
  }

  public getFile(): File | null {
    return this.file;
  }

  public registerRendition(rendition: MovieRendition): void {
    this.renditions.push(rendition);
  }

  public override cleanup(): void {
    if (this.objectUrl && typeof window !== 'undefined' && window.URL && typeof window.URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    // Clean up any blob URLs created for local subtitle tracks
    if (this.subtitles) {
      this.subtitles.forEach((sub) => {
        if (sub.src && sub.src.startsWith('blob:') && typeof window !== 'undefined' && window.URL) {
          try {
            URL.revokeObjectURL(sub.src);
          } catch {}
        }
      });
    }
  }
}
