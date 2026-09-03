import { MovieRendition } from '../../types';

export interface StoredChunk {
  renditionId: string;
  segmentIndex: number;
  data: Uint8Array;
}

export class LocalRepresentationStore {
  private renditions: Map<string, MovieRendition> = new Map();
  private chunks: Map<string, Uint8Array> = new Map();
  private isOpfsSupported: boolean = false;

  constructor() {
    this.isOpfsSupported = typeof window !== 'undefined' && 'navigator' in window && 'storage' in navigator && 'getDirectory' in navigator.storage;
  }

  public isStorageAvailable(): boolean {
    return this.isOpfsSupported || this.chunks !== null;
  }

  public async saveRenditionMetadata(rendition: MovieRendition): Promise<void> {
    this.renditions.set(rendition.resolution, rendition);
  }

  public async getRenditions(): Promise<MovieRendition[]> {
    return Array.from(this.renditions.values());
  }

  public async saveChunk(renditionId: string, segmentIndex: number, data: Uint8Array): Promise<void> {
    const key = `${renditionId}_${segmentIndex}`;
    this.chunks.set(key, data);
  }

  public async getChunk(renditionId: string, segmentIndex: number): Promise<Uint8Array | null> {
    const key = `${renditionId}_${segmentIndex}`;
    return this.chunks.get(key) || null;
  }

  public async deleteRendition(renditionId: string): Promise<void> {
    this.renditions.delete(renditionId);
    for (const key of Array.from(this.chunks.keys())) {
      if (key.startsWith(`${renditionId}_`)) {
        this.chunks.delete(key);
      }
    }
  }

  public async cleanup(): Promise<void> {
    this.renditions.clear();
    this.chunks.clear();
  }
}
