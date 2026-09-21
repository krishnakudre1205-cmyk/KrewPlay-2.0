import { BaseMovieSource } from './MovieSource';
import { SubtitleTrack, AudioTrack } from '../../types';

export class YouTubeSource extends BaseMovieSource {
  private videoId: string;
  private originalUrl: string;

  constructor(
    id: string,
    title: string,
    videoId: string,
    originalUrl?: string,
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = []
  ) {
    super(id, title, 'youtube', subtitles, audioTracks);
    this.videoId = videoId;
    this.originalUrl = originalUrl || `https://www.youtube.com/watch?v=${videoId}`;
  }

  public getVideoId(): string {
    return this.videoId;
  }

  public getOriginalUrl(): string {
    return this.originalUrl;
  }

  public getInitialPlayableUrl(): string {
    return `https://www.youtube.com/watch?v=${this.videoId}`;
  }

  public override hasMultipleRepresentations(): boolean {
    // YouTube manages its own adaptive bitrate inside the official embed
    return false;
  }
}
