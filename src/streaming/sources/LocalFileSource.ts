import { IMovieSource } from './MovieSource';
import { MovieSourceType, MovieRendition, MovieSourceConfig } from '../../types';

export class LocalFileSource implements IMovieSource {
  private id: string;
  private title: string;
  private description: string;
  private localFile?: File;
  private objectUrl: string | null = null;
  private renditions: MovieRendition[] = [];

  constructor(config: MovieSourceConfig) {
    this.id = config.id;
    this.title = config.title;
    this.description = config.description || 'Local File (Instant On-Device Playback)';
    this.localFile = config.localFile;
  }

  public getId(): string {
    return this.id;
  }

  public getType(): MovieSourceType {
    return 'local';
  }

  public getTitle(): string {
    return this.title;
  }

  public getDescription(): string {
    return this.description;
  }

  public getOriginalUrl(): string {
    if (!this.objectUrl && this.localFile) {
      // Instant Blob URL creation for 0-delay playback
      this.objectUrl = URL.createObjectURL(this.localFile);
    }
    return this.objectUrl || '';
  }

  public getManifestUrl(): string | null {
    return null;
  }

  public isAdaptive(): boolean {
    return this.renditions.length > 0;
  }

  public getRenditions(): MovieRendition[] {
    return this.renditions;
  }

  public async prepare(): Promise<void> {
    if (!this.localFile && !this.objectUrl) {
      throw new Error('Local file reference missing');
    }
    // Generate instant Blob URL
    this.getOriginalUrl();
  }

  public destroy(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
