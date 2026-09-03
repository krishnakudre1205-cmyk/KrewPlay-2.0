import { IMovieSource } from './MovieSource';
import { MovieSourceType, MovieRendition, MovieSourceConfig } from '../../types';
import { LocalAbrPreparationManager, LocalAbrStatusUpdate } from '../local/LocalAbrPreparationManager';

export class LocalFileSource implements IMovieSource {
  private id: string;
  private title: string;
  private description: string;
  private localFile?: File;
  private objectUrl: string | null = null;
  private prepManager: LocalAbrPreparationManager;
  private statusMessage: string = 'Local Original';

  constructor(config: MovieSourceConfig) {
    this.id = config.id;
    this.title = config.title;
    this.description = config.description || 'Local File (Instant On-Device Playback)';
    this.localFile = config.localFile;
    this.prepManager = new LocalAbrPreparationManager();

    this.prepManager.setStatusCallback((status: LocalAbrStatusUpdate) => {
      this.statusMessage = status.message;
    });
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
      // Instant 0s delay local playback via Blob URL
      this.objectUrl = URL.createObjectURL(this.localFile);
    }
    return this.objectUrl || '';
  }

  public getManifestUrl(): string | null {
    const renditions = this.getRenditions();
    if (renditions.length > 0) {
      return renditions[0].manifestUrl;
    }
    return null;
  }

  public isAdaptive(): boolean {
    return this.getRenditions().length > 0;
  }

  public getRenditions(): MovieRendition[] {
    return this.prepManager.getReadyRenditions();
  }

  public getStatusMessage(): string {
    return this.statusMessage;
  }

  public async prepare(): Promise<void> {
    if (!this.localFile && !this.objectUrl) {
      throw new Error('Local file reference missing');
    }

    // Initialize instant original Blob URL
    this.getOriginalUrl();

    // Start background progressive ABR preparation if localFile is available
    if (this.localFile) {
      this.prepManager.startPreparation(this.localFile, {
        width: 1920,
        height: 1080,
      });
    }
  }

  public cancelPreparation(): void {
    this.prepManager.cancel();
  }

  public destroy(): void {
    this.prepManager.cleanup().catch(console.error);
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
