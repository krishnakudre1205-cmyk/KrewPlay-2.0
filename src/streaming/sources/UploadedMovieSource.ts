import { BaseMovieSource } from './MovieSource';
import { MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

export class UploadedMovieSource extends BaseMovieSource {
  private videoUrl: string;
  private manifestUrl: string | null;
  private processingStatus: string;

  constructor(
    id: string,
    title: string,
    videoUrl: string,
    manifestUrl: string | null = null,
    processingStatus: string = 'ready_original_only',
    renditions: MovieRendition[] = [],
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = []
  ) {
    super(id, title, 'upload', subtitles, audioTracks);
    this.videoUrl = videoUrl;
    this.manifestUrl = manifestUrl;
    this.processingStatus = processingStatus;
    this.renditions = renditions;

    if (this.renditions.length === 0) {
      this.renditions = [
        {
          resolution: 'original',
          bitrate: 4500000,
          url: videoUrl,
        },
      ];
    }
  }

  public getInitialPlayableUrl(): string {
    return (this.isAdaptiveReady() && this.manifestUrl) ? this.manifestUrl : this.videoUrl;
  }

  public getManifestUrl(): string | null {
    return this.manifestUrl;
  }

  public getProcessingStatus(): string {
    return this.processingStatus;
  }

  public isAdaptiveReady(): boolean {
    return this.processingStatus === 'ready_adaptive' && !!this.manifestUrl;
  }
}
