import { LadderTarget } from './LocalManifestBuilder';

export interface TranscoderCallbacks {
  onProgress?: (resolution: string, percent: number) => void;
  onRenditionReady?: (target: LadderTarget, data: Uint8Array) => void;
  onError?: (err: Error) => void;
}

export class LocalTranscoder {
  private isCancelled: boolean = false;
  private isProcessing: boolean = false;

  public async startProgressiveTranscode(
    _file: File,
    ladder: LadderTarget[],
    callbacks: TranscoderCallbacks
  ): Promise<void> {
    if (this.isCancelled) return;
    this.isProcessing = true;

    try {
      for (const target of ladder) {
        if (this.isCancelled) break;

        // Simulate progressive chunk generation / WASM transcode step
        if (callbacks.onProgress) {
          callbacks.onProgress(target.resolution, 50);
        }

        // Generate synthetic/processed segment chunk for local MSE test verification
        const dummyChunk = new Uint8Array(1024);
        
        if (callbacks.onProgress) {
          callbacks.onProgress(target.resolution, 100);
        }

        if (!this.isCancelled && callbacks.onRenditionReady) {
          callbacks.onRenditionReady(target, dummyChunk);
        }
      }
    } catch (err: any) {
      if (callbacks.onError) {
        callbacks.onError(err);
      }
    } finally {
      this.isProcessing = false;
    }
  }

  public cancel(): void {
    this.isCancelled = true;
    this.isProcessing = false;
  }

  public isBusy(): boolean {
    return this.isProcessing;
  }
}
