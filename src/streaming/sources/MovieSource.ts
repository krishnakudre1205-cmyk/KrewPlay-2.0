import { MovieSourceType, MovieRendition, SubtitleTrack } from '../../types';

export interface IMovieSource {
  getId(): string;
  getTitle(): string;
  getSourceType(): MovieSourceType;
  getInitialPlayableUrl(): string;
  getRepresentations(): MovieRendition[];
  hasMultipleRepresentations(): boolean;
  getSubtitles(): SubtitleTrack[];
  cleanup(): void;
}

export abstract class BaseMovieSource implements IMovieSource {
  protected id: string;
  protected title: string;
  protected sourceType: MovieSourceType;
  protected renditions: MovieRendition[] = [];
  protected subtitles: SubtitleTrack[] = [];

  constructor(
    id: string,
    title: string,
    sourceType: MovieSourceType,
    subtitles: SubtitleTrack[] = []
  ) {
    this.id = id;
    this.title = title;
    this.sourceType = sourceType;
    this.subtitles = subtitles;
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

  public cleanup(): void {
    // Base cleanup hook
  }
}
