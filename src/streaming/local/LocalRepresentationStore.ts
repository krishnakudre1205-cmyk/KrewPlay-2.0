export interface StoredRenditionMeta {
  id: string;
  resolution: string;
  bitrate: number;
  width?: number;
  height?: number;
  sizeBytes: number;
  isComplete: boolean;
}

export class LocalRepresentationStore {
  private inMemoryStore = new Map<string, Blob[]>();
  private metadataStore = new Map<string, StoredRenditionMeta>();

  public async saveChunk(id: string, chunk: Uint8Array): Promise<void> {
    try {
      if (!this.inMemoryStore.has(id)) {
        this.inMemoryStore.set(id, []);
      }
      // Store chunks as Blobs to preserve memory efficiency
      const blobChunk = new Blob([chunk.buffer as ArrayBuffer]);
      this.inMemoryStore.get(id)!.push(blobChunk);
    } catch (err: any) {
      if (err.name === 'QuotaExceededError' || err.message?.includes('quota')) {
        throw new Error('Local storage quota exceeded while building ABR rendition');
      }
      throw err;
    }
  }

  public finalizeRendition(meta: StoredRenditionMeta): void {
    meta.isComplete = true;
    this.metadataStore.set(meta.id, meta);
  }

  public getRenditionBlob(id: string): Blob | null {
    const chunks = this.inMemoryStore.get(id);
    if (!chunks || chunks.length === 0) return null;
    return new Blob(chunks, { type: 'video/mp4' });
  }

  public listRenditions(): StoredRenditionMeta[] {
    return Array.from(this.metadataStore.values()).filter((m) => m.isComplete);
  }

  public deleteRendition(id: string): void {
    this.inMemoryStore.delete(id);
    this.metadataStore.delete(id);
  }

  public cleanupAll(): void {
    this.inMemoryStore.clear();
    this.metadataStore.clear();
  }
}
