import dashjs from 'dashjs';
import { AbrController } from '../AbrController';
import { UploadedMovieSource } from '../sources/UploadedMovieSource';
import { AudioTrack, AbrQuality } from '../../types';
import { AudioTrackManager } from '../audio/AudioTrackManager';

export interface DashAdapterState {
  isInitialized: boolean;
  currentQualityIndex: number;
  availableQualities: { resolution: string; bitrate: number; height: number; width?: number; index?: number }[];
  isMseActive: boolean;
  error: string | null;
  audioTracks?: AudioTrack[];
  currentAudioTrackId?: string | null;
}

export class DashPlaybackAdapter {
  private player: dashjs.MediaPlayerClass | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private abrController: AbrController;
  private isMseActive: boolean = false;
  private onStateChange?: (state: DashAdapterState) => void;
  private cachedAudioTracks: AudioTrack[] = [];
  private selectedAudioTrackId: string | null = null;
  private manualQuality: string | null = null;

  constructor(abrController?: AbrController) {
    this.abrController = abrController || new AbrController();
  }

  public initialize(
    source: UploadedMovieSource,
    videoElement: HTMLVideoElement,
    onStateChange?: (state: DashAdapterState) => void,
    autoPlay: boolean = false
  ): boolean {
    this.onStateChange = onStateChange;
    this.videoElement = videoElement;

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

      try {
        this.player.extend('RequestModifier', () => ({
          modifyRequest: (req: any) => {
            req.headers = req.headers || {};
            req.headers['ngrok-skip-browser-warning'] = '69420';
            return req;
          },
        }), true);
      } catch {}

      // Track segment download metrics for KrewPlay AbrController throughput estimation
      const fragmentEvent = dashjs.MediaPlayer?.events?.FRAGMENT_LOADING_COMPLETED || 'fragmentLoadingCompleted';
      this.player.on(fragmentEvent, (e: any) => {
        if (e.request && e.request.bytesLoaded) {
          let durationMs = 0;
          const req = e.request;
          const start = req.requestStartDate instanceof Date ? req.requestStartDate.getTime() : (typeof req.requestStartDate === 'number' ? req.requestStartDate : 0);
          const end = req.requestEndDate instanceof Date ? req.requestEndDate.getTime() : (typeof req.requestEndDate === 'number' ? req.requestEndDate : 0);
          if (start > 0 && end >= start) {
            durationMs = Math.max(1, end - start);
          } else if (Array.isArray(req.trace) && req.trace.length > 0) {
            const traceSum = req.trace.reduce((acc: number, t: any) => acc + (t.d || 0), 0);
            if (traceSum > 0) durationMs = traceSum;
          }
          if (durationMs <= 0 && typeof this.player?.getAverageThroughput === 'function') {
            const avgKbps = this.player.getAverageThroughput('video');
            if (avgKbps > 0) {
              durationMs = Math.max(1, Math.round((req.bytesLoaded * 8) / avgKbps));
            }
          }
          if (durationMs > 0) {
            this.abrController.recordSample(req.bytesLoaded, durationMs);
            const bufferLen = typeof this.player?.getBufferLength === 'function'
              ? this.player.getBufferLength('video')
              : (this.videoElement && this.videoElement.buffered.length > 0
                  ? Math.max(0, this.videoElement.buffered.end(this.videoElement.buffered.length - 1) - this.videoElement.currentTime)
                  : 10);
            this.updateQualityFromKrewPlayAbr(bufferLen, this.videoElement?.playbackRate || 1.0);
          }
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
      this.player.initialize(videoElement, manifestUrl, autoPlay);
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
      currentQualityIndex: this.abrController.getCurrentQualityIndex(),
      availableQualities: this.getAvailableQualities(),
      isMseActive: true,
      error: null,
      audioTracks: tracks,
      currentAudioTrackId: current?.id || this.selectedAudioTrackId,
    });
  }

  public setManualQuality(quality: string | null): void {
    if (!quality || quality === 'auto') {
      this.manualQuality = null;
      this.abrController.setManualQuality(null);
      return;
    }
    this.manualQuality = quality;
    this.abrController.setManualQuality(quality);
    if (this.player && this.isMseActive) {
      const bitrates = this.player.getBitrateInfoListFor('video');
      if (bitrates && bitrates.length > 0) {
        const targetHeight = parseInt(quality.replace('p', '')) || 720;
        let targetIndex = 0;
        let minDiff = Infinity;
        for (let i = 0; i < bitrates.length; i++) {
          const diff = Math.abs((bitrates[i].height || 0) - targetHeight);
          if (diff < minDiff) {
            minDiff = diff;
            targetIndex = i;
          }
        }
        if (typeof this.player.getQualityFor !== 'function' || this.player.getQualityFor('video') !== targetIndex) {
          this.player.setQualityFor('video', targetIndex);
        }
      }
    }
  }

  public getManualQuality(): string | null {
    return this.manualQuality;
  }

  public selectQuality(quality: string): void {
    this.setManualQuality(quality);
  }

  public getCurrentQuality(): AbrQuality | null {
    if (this.manualQuality && this.manualQuality !== 'auto') {
      const quals = this.abrController.getQualities();
      const q = quals.find(
        (x) => x.resolution.toLowerCase() === this.manualQuality?.toLowerCase()
      );
      if (q) return q;
    }
    const idx = this.abrController.getCurrentQualityIndex();
    return this.abrController.getQualities()[idx] || null;
  }

  public getAvailableQualities(): { resolution: string; bitrate: number; height: number; width?: number }[] {
    if (!this.player || !this.isMseActive) return [];
    try {
      const bitrates = this.player.getBitrateInfoListFor('video');
      if (bitrates && bitrates.length > 0) {
        return bitrates.map((b: any) => {
          const h = b.height || 720;
          const resolution = h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 450 ? '480p' : '360p';
          return {
            resolution,
            bitrate: b.bitrate || 0,
            height: h,
            width: b.width || 0,
          };
        });
      }
    } catch {}
    return [];
  }

  public updateQualityFromKrewPlayAbr(bufferDurationSec: number, playbackRate: number = 1.0): void {
    if (!this.player || !this.isMseActive) return;

    this.abrController.setPlaybackRate(playbackRate);

    // Manual quality overrides ABR selection
    if (this.manualQuality && this.manualQuality !== 'auto') {
      return;
    }

    const optimalQuality = this.abrController.selectOptimalQuality(bufferDurationSec);
    const bitrates = this.player.getBitrateInfoListFor('video');

    if (bitrates && bitrates.length > 0) {
      // Map KrewPlay AbrController resolution choice to dash.js quality index
      const optHeight = optimalQuality.height || parseInt(optimalQuality.resolution.replace('p', '')) || 720;
      let targetIndex = 0;
      let minDiff = Infinity;
      for (let i = 0; i < bitrates.length; i++) {
        const diff = Math.abs((bitrates[i].height || 0) - optHeight);
        if (diff < minDiff) {
          minDiff = diff;
          targetIndex = i;
        }
      }

      // Explicitly set quality via dash.js API (VIDEO ONLY) if different
      const currentQuality = typeof this.player.getQualityFor === 'function' ? this.player.getQualityFor('video') : -1;
      if (currentQuality !== targetIndex) {
        this.player.setQualityFor('video', targetIndex);
      }
    }
  }

  public getIsMseActive(): boolean {
    return this.isMseActive;
  }

  public getPlayer(): dashjs.MediaPlayerClass | null {
    return this.player;
  }

  public getAbrController(): AbrController {
    return this.abrController;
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
    this.videoElement = null;
    this.isMseActive = false;
    this.cachedAudioTracks = [];
    this.selectedAudioTrackId = null;
    this.manualQuality = null;
    this.abrController.reset();
  }

  private updateState(state: DashAdapterState): void {
    if (this.onStateChange) {
      this.onStateChange(state);
    }
  }
}
