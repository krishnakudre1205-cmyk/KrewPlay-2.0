import dashjs from 'dashjs';
import { AbrController } from '../AbrController';
import { UploadedMovieSource } from '../sources/UploadedMovieSource';
import { AudioTrack } from '../../types';
import { AudioTrackManager } from '../audio/AudioTrackManager';

export interface DashAdapterState {
  isInitialized: boolean;
  currentQualityIndex: number;
  availableQualities: { index: number; bitrate: number; height: number }[];
  isMseActive: boolean;
  error: string | null;
  audioTracks?: AudioTrack[];
  currentAudioTrackId?: string | null;
}

export class DashPlaybackAdapter {
  private player: dashjs.MediaPlayerClass | null = null;
  private abrController: AbrController;
  private isMseActive: boolean = false;
  private onStateChange?: (state: DashAdapterState) => void;
  private cachedAudioTracks: AudioTrack[] = [];
  private selectedAudioTrackId: string | null = null;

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

      // Listen for stream initialization to capture available audio tracks
      const streamInitEvent = dashjs.MediaPlayer?.events?.STREAM_INITIALIZED || 'streamInitialized';
      this.player.on(streamInitEvent, () => {
        this.refreshAudioTracks();
      });

      // Listen for track changes rendered to keep track selection in sync
      const trackChangeEvent = dashjs.MediaPlayer?.events?.TRACK_CHANGE_RENDERED || 'trackChangeRendered';
      this.player.on(trackChangeEvent, (e: any) => {
        if (e.mediaType === 'audio') {
          this.refreshAudioTracks();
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
        audioTracks: [],
        currentAudioTrackId: null,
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

  /**
   * Retrieves the normalized list of audio tracks available from the DASH manifest.
   */
  public getAudioTracks(): AudioTrack[] {
    if (!this.player || !this.isMseActive) return this.cachedAudioTracks;

    try {
      const rawTracks = this.player.getTracksFor('audio');
      if (rawTracks && rawTracks.length > 0) {
        this.cachedAudioTracks = rawTracks.map((m: any, idx: number) => {
          const rawId = m.id !== null && m.id !== undefined ? String(m.id) : String(m.index ?? idx);
          const rawLabel = m.labels && m.labels.length > 0 && m.labels[0]?.text ? m.labels[0].text : undefined;
          return AudioTrackManager.createTrack({
            id: rawId,
            label: rawLabel,
            language: m.lang || undefined,
            codec: m.codec || undefined,
            role: Array.isArray(m.roles) && m.roles.length > 0 ? m.roles[0] : undefined,
          });
        });
      }
    } catch (err) {
      console.warn('[DashPlaybackAdapter] Could not read audio tracks from dash.js:', err);
    }

    return this.cachedAudioTracks;
  }

  /**
   * Returns the currently active audio track.
   */
  public getCurrentAudioTrack(): AudioTrack | null {
    if (!this.player || !this.isMseActive) return null;

    try {
      const current = this.player.getCurrentTrackFor('audio');
      if (!current) {
        if (this.selectedAudioTrackId) {
          const matched = this.cachedAudioTracks.find((t) => t.id === this.selectedAudioTrackId || t.language === this.selectedAudioTrackId);
          if (matched) return matched;
        }
        return this.cachedAudioTracks.find((t) => t.default) || this.cachedAudioTracks[0] || null;
      }
      const trackId = current.id !== null && current.id !== undefined ? String(current.id) : String(current.index);
      const currentNorm = AudioTrackManager.normalizeLanguage(current.lang).code;
      return (
        this.cachedAudioTracks.find((t) => t.id === trackId || t.language === currentNorm || t.language === current.lang) ||
        AudioTrackManager.createTrack({
          id: trackId,
          language: current.lang || undefined,
          codec: current.codec || undefined,
        })
      );
    } catch {
      return null;
    }
  }

  /**
   * Selects an audio track by ID or language.
   * Modifies only the audio AdaptationSet without affecting video ABR.
   */
  public selectAudioTrack(trackIdOrLang: string): boolean {
    if (!this.player || !this.isMseActive) return false;

    try {
      const rawTracks = this.player.getTracksFor('audio');
      if (!rawTracks || rawTracks.length === 0) return false;

      const normTarget = AudioTrackManager.normalizeLanguage(trackIdOrLang);

      const target = rawTracks.find((m: any, idx: number) => {
        const id = m.id !== null && m.id !== undefined ? String(m.id) : String(m.index ?? idx);
        const normTrackLang = AudioTrackManager.normalizeLanguage(m.lang).code;
        return (
          id === trackIdOrLang ||
          m.lang === trackIdOrLang ||
          normTrackLang === normTarget.code ||
          normTrackLang === trackIdOrLang ||
          String(m.index) === trackIdOrLang
        );
      });

      if (target) {
        this.player.setCurrentTrack(target);
        this.selectedAudioTrackId = target.id !== null && target.id !== undefined ? String(target.id) : String(target.index);
        this.refreshAudioTracks();
        return true;
      }
      return false;
    } catch (err) {
      console.error('[DashPlaybackAdapter] Failed to select audio track:', err);
      return false;
    }
  }

  private refreshAudioTracks(): void {
    const tracks = this.getAudioTracks();
    const current = this.getCurrentAudioTrack();
    this.updateState({
      isInitialized: true,
      currentQualityIndex: 0,
      availableQualities: [],
      isMseActive: true,
      error: null,
      audioTracks: tracks,
      currentAudioTrackId: current?.id || this.selectedAudioTrackId,
    });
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

      // Explicitly set quality via dash.js API (VIDEO ONLY)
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
    this.cachedAudioTracks = [];
    this.selectedAudioTrackId = null;
  }

  private updateState(state: DashAdapterState): void {
    if (this.onStateChange) {
      this.onStateChange(state);
    }
  }
}
