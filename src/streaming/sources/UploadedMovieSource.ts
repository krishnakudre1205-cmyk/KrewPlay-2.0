import { BaseMovieSource } from './MovieSource';
import { MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

export class UploadedMovieSource extends BaseMovieSource {
  private videoUrl: string;
  private manifestUrl: string | null;
  private processingStatus: string;
  private isOriginalPlayable: boolean;
  private isInstantPlayReady: boolean;
  private playableUrl: string | null;

  constructor(
    id: string,
    title: string,
    videoUrl: string,
    manifestUrl: string | null = null,
    processingStatus: string = 'ready_original_only',
    renditions: MovieRendition[] = [],
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = [],
    isOriginalPlayable: boolean = true,
    isInstantPlayReady: boolean = false,
    playableUrl: string | null = null
  ) {
    super(id, title, 'upload', subtitles, audioTracks);
    this.videoUrl = videoUrl;
    this.manifestUrl = manifestUrl;
    this.processingStatus = processingStatus;
    this.renditions = renditions;
    this.isOriginalPlayable = isOriginalPlayable;
    this.isInstantPlayReady = isInstantPlayReady || isOriginalPlayable;
    this.playableUrl = playableUrl;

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
    if (this.isAdaptiveReady() && this.manifestUrl) {
      return this.manifestUrl;
    }
    if (this.playableUrl) {
      return this.playableUrl;
    }
    return this.videoUrl;
  }

  public getManifestUrl(): string | null {
    return this.manifestUrl;
  }

  public getPlayableUrl(): string | null {
    return this.playableUrl;
  }

  public getProcessingStatus(): string {
    return this.processingStatus;
  }

  public getVideoUrl(): string {
    return this.videoUrl;
  }

  public hasAdaptiveManifest(): boolean {
    return Boolean(this.manifestUrl);
  }

  public isAdaptiveReady(): boolean {
    return Boolean(this.manifestUrl) && (this.processingStatus === 'ready_adaptive' || this.processingStatus === 'playable');
  }

  public isPlayableOriginal(): boolean {
    return this.isOriginalPlayable || this.processingStatus === 'ready_original_only';
  }

  public isPlayable(): boolean {
    return this.isAdaptiveReady() || this.isInstantPlayReady || this.isPlayableOriginal() || this.processingStatus === 'playable';
  }
}
