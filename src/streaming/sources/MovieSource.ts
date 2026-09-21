import { MovieSourceType, MovieRendition, SubtitleTrack, AudioTrack } from '../../types';

export interface IMovieSource {
  getId(): string;
  getTitle(): string;
  getSourceType(): MovieSourceType;
  getInitialPlayableUrl(): string;
  getRepresentations(): MovieRendition[];
  hasMultipleRepresentations(): boolean;
  getSubtitles(): SubtitleTrack[];
  getAudioTracks(): AudioTrack[];
  cleanup(): void;
}

export abstract class BaseMovieSource implements IMovieSource {
  protected id: string;
  protected title: string;
  protected sourceType: MovieSourceType;
  protected renditions: MovieRendition[] = [];
  protected subtitles: SubtitleTrack[] = [];
  protected audioTracks: AudioTrack[] = [];

  constructor(
    id: string,
    title: string,
    sourceType: MovieSourceType,
    subtitles: SubtitleTrack[] = [],
    audioTracks: AudioTrack[] = []
  ) {
    this.id = id;
    this.title = title;
    this.sourceType = sourceType;
    this.subtitles = subtitles;
    this.audioTracks = audioTracks;
  }

  public getId(): string {
    return this.id;
  }

  public getTitle(): string {
    return this.title;
  }

  public getSourceType(): MovieSourceType {
    return this.sourceType;
  }

  public abstract getInitialPlayableUrl(): string;

  public getRepresentations(): MovieRendition[] {
    return this.renditions;
  }

  public hasMultipleRepresentations(): boolean {
    return this.renditions.length > 1;
  }

  public getSubtitles(): SubtitleTrack[] {
    return this.subtitles;
  }

  public getAudioTracks(): AudioTrack[] {
    return this.audioTracks;
  }

  public cleanup(): void {
    // Base cleanup hook
  }
}

