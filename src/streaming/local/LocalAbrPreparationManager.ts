import { MovieRendition } from '../../types';
import { LocalRepresentationStore } from './LocalRepresentationStore';
import { LocalManifestBuilder, SourceMediaInfo } from './LocalManifestBuilder';
import { LocalTranscoder } from './LocalTranscoder';

export type LocalAbrState =
  | 'local_original'
  | 'preparing'
  | 'rendition_ready'
  | 'active'
  | 'failed'
  | 'cancelled';

export interface LocalAbrStatusUpdate {
  state: LocalAbrState;
  message: string;
  readyRenditions: MovieRendition[];
  currentProgress?: number;
}

export class LocalAbrPreparationManager {
  private store: LocalRepresentationStore;
  private transcoder: LocalTranscoder;
  private state: LocalAbrState = 'local_original';
  private readyRenditions: MovieRendition[] = [];
  private onStatusChange?: (status: LocalAbrStatusUpdate) => void;

  constructor() {
    this.store = new LocalRepresentationStore();
    this.transcoder = new LocalTranscoder();
  }

  public setStatusCallback(callback: (status: LocalAbrStatusUpdate) => void): void {
    this.onStatusChange = callback;
  }

  public getState(): LocalAbrState {
    return this.state;
  }

  public getReadyRenditions(): MovieRendition[] {
    return this.readyRenditions;
  }

  public startPreparation(
    _file: File,
    sourceInfo: SourceMediaInfo
  ): void {
    // Capability Check: Graceful Fallback if browser/mobile is not supported
    if (!this.transcoder.canRunLocalAbr()) {
      this.state = 'local_original';
      this.notifyStatus('Local Original (Single Representation)');
      return;
    }

    const ladder = LocalManifestBuilder.calculateTargetLadder(sourceInfo);
    if (ladder.length === 0) {
      this.state = 'local_original';
      this.notifyStatus('Local Original');
      return;
    }

    this.state = 'preparing';
    this.notifyStatus('Preparing Adaptive Quality...', 0);

    // Process lowest target resolution first for progressive availability
    const target = ladder[0];
    this.transcoder.startJob(
      {
        jobId: `job_${target.resolution}`,
        targetResolution: target.resolution,
        width: target.width,
        height: target.height,
        bitrate: target.bitrate,
      },
      (progress) => {
        if (this.state === 'preparing') {
          this.notifyStatus(`Preparing ${target.resolution}...`, progress);
        }
      },
      async (_resId, outputData) => {
        if (this.state === 'cancelled') return;

        // Register new rendition progressively
        const blob = new Blob([outputData.buffer as ArrayBuffer], { type: 'video/mp4' });
        const blobUrl = URL.createObjectURL(blob);
        const rendition = LocalManifestBuilder.buildRenditionObject(target, blobUrl);

        await this.store.saveRenditionMetadata(rendition);
        this.readyRenditions.push(rendition);

        this.state = 'active';
        this.notifyStatus(`${target.resolution} Ready - Adaptive Quality Active`, 100);
      },
      (err) => {
        console.warn('[LocalAbrPreparationManager] Fallback to Local Original:', err.message);
        this.state = 'local_original';
        this.notifyStatus('Local Original');
      }
    );
  }

  public cancel(): void {
    this.transcoder.cancelJob();
    this.state = 'cancelled';
    this.notifyStatus('Adaptive Preparation Cancelled');
  }

  public async cleanup(): Promise<void> {
    this.cancel();
    await this.store.cleanup();
    for (const r of this.readyRenditions) {
      if (r.manifestUrl && r.manifestUrl.startsWith('blob:')) {
        URL.revokeObjectURL(r.manifestUrl);
      }
    }
    this.readyRenditions = [];
  }

  private notifyStatus(message: string, currentProgress?: number): void {
    if (this.onStatusChange) {
      this.onStatusChange({
        state: this.state,
        message,
        readyRenditions: [...this.readyRenditions],
        currentProgress,
      });
    }
  }
}
