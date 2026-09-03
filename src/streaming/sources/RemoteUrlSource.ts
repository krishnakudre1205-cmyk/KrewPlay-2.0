import { IMovieSource } from './MovieSource';
import { MovieSourceType, MovieRendition, MovieSourceConfig } from '../../types';

export class RemoteUrlSource implements IMovieSource {
  private id: string;
  private title: string;
  private description: string;
  private videoUrl: string;
  private isValidated: boolean = false;

  constructor(config: MovieSourceConfig) {
    this.id = config.id;
    this.title = config.title;
    this.description = config.description || 'Pasted Direct Video Stream';
    this.videoUrl = config.videoUrl || '';
  }

  public getId(): string {
    return this.id;
  }

  public getType(): MovieSourceType {
    return 'url';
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
    // If URL is an HLS/DASH manifest URL (.m3u8 / .mpd)
    if (this.videoUrl.endsWith('.m3u8') || this.videoUrl.endsWith('.mpd')) {
      return this.videoUrl;
    }
    return null;
  }

  public isAdaptive(): boolean {
    return this.getManifestUrl() !== null;
  }

  public getRenditions(): MovieRendition[] {
    return [];
  }

  public static validateUrlSyntax(url: string): boolean {
    if (!url || typeof url !== 'string') return false;
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  public async prepare(): Promise<void> {
    if (!RemoteUrlSource.validateUrlSyntax(this.videoUrl)) {
      throw new Error('Invalid URL format. Must start with http:// or https://');
    }
    this.isValidated = true;
  }

  public isReady(): boolean {
    return this.isValidated;
  }

  public destroy(): void {
    // No local resources to release
  }
}
