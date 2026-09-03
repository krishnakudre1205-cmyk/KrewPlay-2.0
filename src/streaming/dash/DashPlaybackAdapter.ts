import dashjs from 'dashjs';
import { AbrController } from '../AbrController';
import { UploadedMovieSource } from '../sources/UploadedMovieSource';

export interface DashAdapterState {
  isInitialized: boolean;
  currentQualityIndex: number;
  availableQualities: { index: number; bitrate: number; height: number }[];
  isMseActive: boolean;
  error: string | null;
}

export class DashPlaybackAdapter {
  private player: dashjs.MediaPlayerClass | null = null;
  private abrController: AbrController;
  private isMseActive: boolean = false;
  private onStateChange?: (state: DashAdapterState) => void;

  constructor(abrController?: AbrController) {
    this.abrController = abrController || new AbrController();
  }

  public initialize(
    source: UploadedMovieSource,
    videoElement: HTMLVideoElement,
    onStateChange?: (state: DashAdapterState) => void
  ): boolean {
    this.onStateChange = onStateChange;

    const manifestUrl = source.getManifestUrl();
    if (!source.isAdaptiveReady() || !manifestUrl) {
      console.warn('[DashPlaybackAdapter] Movie source is not ready_adaptive. Using native HTTP Range fallback.');
      return false;
    }

    try {
      this.player = dashjs.MediaPlayer().create();

      // Configure dash.js to disable its internal ABR auto-switching
      // so KrewPlay's AbrController remains the SINGLE AUTHORITATIVE QUALITY DECISION LAYER.
      this.player.updateSettings({
        streaming: {
          abr: {
            autoSwitchBitrate: { video: false },
          },
          buffer: {
            fastSwitchEnabled: true,
          },
        },
      });

      // Track segment download metrics for KrewPlay AbrController throughput estimation
      const fragmentEvent = dashjs.MediaPlayer?.events?.FRAGMENT_LOADING_COMPLETED || 'fragmentLoadingCompleted';
      this.player.on(fragmentEvent, (e: any) => {
        if (e.request && e.request.bytesLoaded && e.request.duration) {
          const durationMs = e.request.duration * 1000;
          this.abrController.recordSample(e.request.bytesLoaded, durationMs);
        }
      });

      // Attach dash.js player to HTML5 video element via MediaSource API
      this.player.initialize(videoElement, manifestUrl, true);
      this.isMseActive = true;

      this.updateState({
        isInitialized: true,
        currentQualityIndex: 0,
        availableQualities: [],
        isMseActive: true,
        error: null,
      });

      return true;
    } catch (err: any) {
      console.error('[DashPlaybackAdapter] Failed to initialize dash.js MSE player:', err);
      this.cleanup();
      if (this.onStateChange) {
        this.onStateChange({
          isInitialized: false,
          currentQualityIndex: 0,
          availableQualities: [],
          isMseActive: false,
          error: err.message || 'MSE initialization failed',
        });
      }
      return false;
    }
  }

  public updateQualityFromKrewPlayAbr(bufferDurationSec: number): void {
    if (!this.player || !this.isMseActive) return;

    const optimalQuality = this.abrController.selectOptimalQuality(bufferDurationSec);
    const bitrates = this.player.getBitrateInfoListFor('video');

    if (bitrates && bitrates.length > 0) {
      // Map KrewPlay AbrController resolution choice to dash.js quality index
      let targetIndex = 0;
      for (let i = 0; i < bitrates.length; i++) {
        if (bitrates[i].height <= (optimalQuality.height || 720)) {
          targetIndex = i;
        }
      }

      // Explicitly set quality via dash.js API
      this.player.setQualityFor('video', targetIndex);
    }
  }

  public getIsMseActive(): boolean {
    return this.isMseActive;
  }

  public cleanup(): void {
    if (this.player) {
      try {
        this.player.reset();
      } catch {
        // cleanup safety
      }
      this.player = null;
    }
    this.isMseActive = false;
  }

  private updateState(state: DashAdapterState): void {
    if (this.onStateChange) {
      this.onStateChange(state);
    }
  }
}
