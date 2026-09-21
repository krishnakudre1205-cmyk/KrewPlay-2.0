import { LocalFileSource } from '../sources/LocalFileSource';
import { LocalCapabilities } from './LocalCapabilities';
import { LocalManifestBuilder, SourceVideoMeta, LadderTarget } from './LocalManifestBuilder';
import { LocalRepresentationStore } from './LocalRepresentationStore';
import { LocalTranscoder } from './LocalTranscoder';

export type LocalAbrStatus =
  | 'original_active'
  | 'preparing'
  | 'rendition_ready'
  | 'adaptive_active'
  | 'cancelled'
  | 'failed';

export interface LocalAbrState {
  status: LocalAbrStatus;
  statusText: string;
  readyResolutions: string[];
  currentProgressPercent: number;
}

export class LocalAbrPreparationManager {
  private store: LocalRepresentationStore;
  private transcoder: LocalTranscoder;
  private state: LocalAbrState;
  private source: LocalFileSource | null = null;
  private onStateChange?: (state: LocalAbrState) => void;

  constructor() {
    this.store = new LocalRepresentationStore();
    this.transcoder = new LocalTranscoder();
    this.state = {
      status: 'original_active',
      statusText: 'Local Original (Single Representation)',
      readyResolutions: [],
      currentProgressPercent: 0,
    };
  }

  public prepareLocalFile(
    source: LocalFileSource,
    meta: SourceVideoMeta,
    onStateChange?: (state: LocalAbrState) => void
  ): void {
    this.source = source;
    this.onStateChange = onStateChange;

    const capabilities = LocalCapabilities.inspect();

    // Mandatory Fallback: If browser lacks WebAssembly, Worker, MediaSource or RAM, lock to Original
    if (!capabilities.isFullyCapableForLocalAbr) {
      this.updateState({
        status: 'original_active',
        statusText: 'Local Original (Device Constrained)',
        readyResolutions: ['original'],
        currentProgressPercent: 100,
      });
      return;
    }

    const file = source.getFile();
    if (!file) {
      this.updateState({
        status: 'original_active',
        statusText: 'Local Original (No File Handle)',
        readyResolutions: ['original'],
        currentProgressPercent: 100,
      });
      return;
    }

    const ladder = LocalManifestBuilder.calculateRepresentationLadder(meta);
    if (ladder.length <= 1) {
      this.updateState({
        status: 'original_active',
        statusText: 'Local Original (Low Resolution Source)',
        readyResolutions: ['original'],
        currentProgressPercent: 100,
      });
      return;
    }

    this.updateState({
      status: 'preparing',
      statusText: 'Preparing Adaptive Quality in Background...',
      readyResolutions: [],
      currentProgressPercent: 0,
    });

    this.transcoder.startProgressiveTranscode(file, ladder, {
      onProgress: (res, percent) => {
        this.updateState({
          currentProgressPercent: percent,
          statusText: `Transcoding ${res} (${percent}%)...`,
        });
      },
      onRenditionReady: (target: LadderTarget, data: Uint8Array) => {
        this.handleRenditionCompleted(target, data);
      },
      onError: (err: Error) => {
        console.warn('[LocalAbrPreparationManager] Background transcode failed, falling back to Local Original:', err);
        this.updateState({
          status: 'failed',
          statusText: 'Adaptive Preparation Failed (Fallback to Original)',
          readyResolutions: this.state.readyResolutions,
          currentProgressPercent: 0,
        });
      },
    });
  }

  private handleRenditionCompleted(target: LadderTarget, data: Uint8Array): void {
    if (!this.source) return;

    try {
      const renditionId = `${this.source.getId()}_${target.resolution}`;
      
      this.store.saveChunk(renditionId, data);
      this.store.finalizeRendition({
        id: renditionId,
        resolution: target.resolution,
        bitrate: target.bitrate,
        width: target.width,
        height: target.height,
        sizeBytes: data.byteLength,
        isComplete: true,
      });

      const blob = this.store.getRenditionBlob(renditionId);
      if (blob) {
        const renditionUrl = URL.createObjectURL(blob);
        const rendition = LocalManifestBuilder.buildLocalRendition(target, renditionUrl);
        this.source.registerRendition(rendition);
      }

      const updatedReady = [...this.state.readyResolutions, target.resolution];
      this.updateState({
        status: updatedReady.length > 1 ? 'adaptive_active' : 'rendition_ready',
        statusText: `${target.resolution} ABR Ready (${updatedReady.join(', ')})`,
        readyResolutions: updatedReady,
        currentProgressPercent: 100,
      });
    } catch (err: any) {
      console.warn('[LocalAbrPreparationManager] Failed to register rendition:', err);
    }
  }

  public cancel(): void {
    this.transcoder.cancel();
    this.store.cleanupAll();
    this.updateState({
      status: 'cancelled',
      statusText: 'Adaptive Preparation Cancelled (Local Original Active)',
      readyResolutions: [],
      currentProgressPercent: 0,
    });
  }

  public getState(): LocalAbrState {
    return this.state;
  }

  private updateState(newState: Partial<LocalAbrState>): void {
    this.state = { ...this.state, ...newState };
    if (this.onStateChange) {
      this.onStateChange(this.state);
    }
  }
}
