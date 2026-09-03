import { IMovieSource } from './MovieSource';
import { MovieSourceType, MovieRendition, MovieSourceConfig } from '../../types';

export class UploadedMovieSource implements IMovieSource {
  private id: string;
  private title: string;
  private description: string;
  private videoUrl: string;
  private renditions: MovieRendition[];

  constructor(config: MovieSourceConfig) {
    this.id = config.id;
    this.title = config.title;
    this.description = config.description || '';
    this.videoUrl = config.videoUrl || '';
    this.renditions = config.renditions || [];
  }

  public getId(): string {
    return this.id;
  }

  public getType(): MovieSourceType {
    return 'upload';
  }

  public getTitle(): string {
    return this.title;
  }

  public getDescription(): string {
    return this.description;
  }

  public getOriginalUrl(): string {
    return this.videoUrl;
  }

  public getManifestUrl(): string | null {
    if (this.renditions.length > 0) {
      return this.renditions[0].manifestUrl;
    }
    return null;
  }

  public isAdaptive(): boolean {
    return this.renditions.length > 0;
  }

  public getRenditions(): MovieRendition[] {
    return this.renditions;
  }

  public async prepare(): Promise<void> {
    // Uploaded server movie is pre-validated
    return Promise.resolve();
  }

  public destroy(): void {
    // No cleanup required for server URLs
  }
}
