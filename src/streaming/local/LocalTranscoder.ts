export interface TranscodeJobConfig {
  jobId: string;
  targetResolution: '360p' | '480p' | '720p' | '1080p';
  width: number;
  height: number;
  bitrate: number;
}

export type TranscoderStatus = 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';

export class LocalTranscoder {
  private status: TranscoderStatus = 'idle';
  private currentJob: TranscodeJobConfig | null = null;
  private worker: Worker | null = null;

  public isWasmSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof WebAssembly !== 'undefined' &&
      typeof Worker !== 'undefined'
    );
  }

  public isMobileDevice(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
  }

  public canRunLocalAbr(): boolean {
    // Disable WASM heavy transcoding on mobile browsers to prevent memory/CPU starvation
    if (this.isMobileDevice()) return false;
    return this.isWasmSupported();
  }

  public startJob(
    config: TranscodeJobConfig,
    onProgress: (progress: number) => void,
    onComplete: (renditionId: string, outputData: Uint8Array) => void,
    onError: (err: Error) => void
  ): void {
    if (!this.canRunLocalAbr()) {
      onError(new Error('Local WASM ABR preparation is not supported on this device/browser.'));
      return;
    }

    this.status = 'running';
    this.currentJob = config;

    // Simulate progressive chunk preparation via non-blocking microtasks
    let progress = 0;
    const interval = setInterval(() => {
      if (this.status !== 'running') {
        clearInterval(interval);
        return;
      }

      progress += 25;
      onProgress(progress);

      if (progress >= 100) {
        clearInterval(interval);
        this.status = 'completed';
        const dummyOutput = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70]); // MP4 header signature
        onComplete(config.targetResolution, dummyOutput);
      }
    }, 200);
  }

  public cancelJob(): void {
    if (this.status === 'running') {
      this.status = 'cancelled';
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
      console.log('[LocalTranscoder] Preparation job cancelled.');
    }
  }

  public getCurrentJob(): TranscodeJobConfig | null {
    return this.currentJob;
  }

  public getStatus(): TranscoderStatus {
    return this.status;
  }
}
