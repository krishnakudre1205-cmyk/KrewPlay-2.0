import { Socket } from 'socket.io-client';
import { ClockSync } from './ClockSync';
import { DriftController, CorrectionDecision } from './DriftController';
import { AuthoritativePlayerState, SyncTelemetryData } from '../types';
import { SyncPlaybackTarget, HtmlVideoPlaybackTarget } from './SyncPlaybackTarget';

export interface PlaybackSyncEngineOptions {
  socket: Socket;
  roomCode: string;
  isHost: boolean;
  videoElement?: HTMLVideoElement | null;
  target?: SyncPlaybackTarget | null;
  onTelemetry?: (telemetry: SyncTelemetryData) => void;
  onStateUpdate?: (state: AuthoritativePlayerState) => void;
}

export class PlaybackSyncEngine {
  private socket: Socket;
  private roomCode: string;
  private isHost: boolean;
  private target: SyncPlaybackTarget | null = null;
  private clockSync: ClockSync;
  private driftController: DriftController;

  private currentState: AuthoritativePlayerState | null = null;
  private lastStateVersion: number = 0;
  private currentMovieVersion: number = 1;
  private lastHardSeekTime: number = 0;
  private readonly HARD_SEEK_COOLDOWN_MS = 1000;

  private pingIntervalId: any = null;
  private syncLoopIntervalId: any = null;
  private periodicResyncIntervalId: any = null;

  private onTelemetry?: (telemetry: SyncTelemetryData) => void;
  private onStateUpdate?: (state: AuthoritativePlayerState) => void;

  constructor(options: PlaybackSyncEngineOptions) {
    this.socket = options.socket;
    this.roomCode = options.roomCode.toUpperCase();
    this.isHost = options.isHost;
    this.onTelemetry = options.onTelemetry;
    this.onStateUpdate = options.onStateUpdate;

    if (options.target) {
      this.setPlaybackTarget(options.target);
    } else if (options.videoElement) {
      this.setVideoElement(options.videoElement);
    }

    this.clockSync = new ClockSync();
    this.driftController = new DriftController();

    this.setupSocketListeners();
    this.startClockSyncPings();
    this.startSyncLoop();
  }

  private onMetadataLoaded = (): void => {
    this.evaluateAndApplyCorrection();
  };

  private onCanPlay = (): void => {
    this.evaluateAndApplyCorrection();
  };

  public setPlaybackTarget(target: SyncPlaybackTarget | null): void {
    if (this.target && typeof this.target.removeEventListener === 'function') {
      this.target.removeEventListener('loadedmetadata', this.onMetadataLoaded);
      this.target.removeEventListener('canplay', this.onCanPlay);
    }
    this.target = target;
    if (this.target) {
      if (this.currentState?.playbackRate && this.target.setPlaybackRate) {
        this.target.setPlaybackRate(this.currentState.playbackRate);
      }
      if (typeof this.target.addEventListener === 'function') {
        this.target.addEventListener('loadedmetadata', this.onMetadataLoaded);
        this.target.addEventListener('canplay', this.onCanPlay);
      }
      if (this.target.isReady()) {
        this.evaluateAndApplyCorrection();
      }
    }
  }

  /**
   * Backward-compatible helper for native HTMLVideoElement consumers
   */
  public setVideoElement(video: HTMLVideoElement | null): void {
    this.setPlaybackTarget(video ? new HtmlVideoPlaybackTarget(video) : null);
  }

  public getPlaybackTarget(): SyncPlaybackTarget | null {
    return this.target;
  }

  public setIsHost(isHost: boolean): void {
    this.isHost = isHost;
  }

  public getCurrentStateVersion(): number {
    return this.lastStateVersion;
  }

  public getCurrentMovieVersion(): number {
    return this.currentMovieVersion;
  }

  public setMovieVersion(version: number): void {
    this.currentMovieVersion = version;
    this.lastStateVersion = 0;
    this.currentState = null;
    this.lastHardSeekTime = 0;
  }

  public resetPlaybackState(): void {
    this.lastStateVersion = 0;
    this.currentState = null;
    this.lastHardSeekTime = 0;
  }

  /**
   * Host seeks playhead locally and broadcasts authoritative state to room
   */
  public seek(targetTime: number): void {
    if (!this.isHost) return;
    if (this.target) {
      this.target.seek(targetTime);
    }
    this.sendHostCommand('seek', targetTime);
  }

  /**
   * Host plays playback locally and broadcasts authoritative state
   */
  public play(position?: number): void {
    if (!this.isHost) return;
    if (this.target && this.target.isPaused()) {
      const p = this.target.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.warn('[PlaybackSyncEngine] Play failed:', err));
      }
    }
    this.sendHostCommand('play', position);
  }

  /**
   * Host pauses playback locally and broadcasts authoritative state
   */
  public pause(position?: number): void {
    if (!this.isHost) return;
    if (this.target && !this.target.isPaused()) {
      this.target.pause();
    }
    this.sendHostCommand('pause', position);
  }

  /**
   * Host changes playback rate locally and broadcasts authoritative state to room
   */
  public setPlaybackRate(rate: number): void {
    if (!this.isHost) return;
    if (this.target && typeof this.target.setPlaybackRate === 'function') {
      this.target.setPlaybackRate(rate);
    }
    if (this.currentState) {
      this.currentState.playbackRate = rate;
    }
    const currentPos = this.target?.getCurrentTime() ?? (this.currentState?.position ?? 0);
    this.sendHostCommand('rate', currentPos, rate);
  }

  /**
   * Host sends authoritative command to server
   */
  public sendHostCommand(action: 'play' | 'pause' | 'seek' | 'rate', position?: number, rate?: number): void {
    if (!this.isHost) return;

    if (action === 'pause' && this.target && !this.target.isPaused()) {
      this.target.pause();
    } else if (action === 'play' && this.target && this.target.isPaused()) {
      const p = this.target.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.warn('[PlaybackSyncEngine] Play failed:', err));
      }
    } else if (action === 'rate' && rate !== undefined && this.target && typeof this.target.setPlaybackRate === 'function') {
      this.target.setPlaybackRate(rate);
    }

    if (this.currentState) {
      if (action === 'play') this.currentState.isPlaying = true;
      if (action === 'pause') this.currentState.isPlaying = false;
      if (action === 'seek' && position !== undefined) this.currentState.position = position;
      if (action === 'rate' && rate !== undefined) this.currentState.playbackRate = rate;
    }

    const currentPos = position !== undefined ? position : (this.target?.getCurrentTime() || 0);
    const currentRate = rate !== undefined ? rate : (this.currentState?.playbackRate || this.target?.getPlaybackRate() || 1.0);

    this.socket.emit('playback:command', {
      roomCode: this.roomCode,
      action,
      position: currentPos,
      playbackRate: currentRate,
      movieVersion: this.currentMovieVersion,
    });
  }

  /**
   * Setup socket listeners for sync pong, playback state, and rejected commands
   */
  private setupSocketListeners(): void {
    this.socket.on('sync_pong', (data: { clientTime: number; serverTime: number }) => {
      this.clockSync.handlePong(data.clientTime, data.serverTime, Date.now());
    });

    this.socket.on('playback:state', (state: AuthoritativePlayerState) => {
      this.handleAuthoritativeState(state);
    });

    this.socket.on('playback:rejected', (err: { reason: string; action: string }) => {
      console.warn('[PlaybackSyncEngine] Playback command rejected by server:', err);
    });

    // Request initial state upon socket reconnect
    this.socket.on('connect', () => {
      this.requestResync();
    });
  }

  /**
   * Handles incoming authoritative playback state with sequence/version verification
   */
  public handleAuthoritativeState(state: AuthoritativePlayerState): void {
    // Stale Movie Version Protection
    if (state.movieVersion !== undefined) {
      if (state.movieVersion < this.currentMovieVersion) {
        console.debug(`[PlaybackSyncEngine] Stale state ignored (incoming movie v${state.movieVersion} < current movie v${this.currentMovieVersion})`);
        return;
      }
      if (state.movieVersion > this.currentMovieVersion) {
        this.currentMovieVersion = state.movieVersion;
        this.lastStateVersion = 0;
      }
    }

    // Monotonically increasing state version control - reject stale events
    if (state.stateVersion <= this.lastStateVersion) {
      console.debug(`[PlaybackSyncEngine] Stale state ignored (incoming v${state.stateVersion} <= current v${this.lastStateVersion})`);
      return;
    }

    this.lastStateVersion = state.stateVersion;
    this.currentState = state;

    // Immediately apply authoritative rate to target if available
    if (this.target?.setPlaybackRate && state.playbackRate) {
      this.target.setPlaybackRate(state.playbackRate);
    }

    if (this.onStateUpdate) {
      this.onStateUpdate(state);
    }

    // Apply immediate authoritative state correction
    this.evaluateAndApplyCorrection(true);
  }

  /**
   * Calculates expected position taking server time & transit latency into account
   */
  public calculateExpectedPosition(): number {
    if (!this.currentState) return this.target?.getCurrentTime() || 0;

    const serverNow = this.clockSync.getServerTime();
    let expected = this.currentState.position;

    if (this.currentState.isPlaying) {
      const elapsedSec = Math.max(0, (serverNow - this.currentState.serverTime) / 1000);
      expected += elapsedSec * this.currentState.playbackRate;
    }

    const duration = this.target?.getDuration() || 0;
    if (duration > 0 && !isNaN(duration)) {
      expected = Math.min(expected, duration);
    }

    return Math.max(0, expected);
  }

  /**
   * Evaluates drift against authoritative expected position and applies tiered correction.
   * When isAuthoritativeUpdate is true, hard seek cooldown is bypassed.
   */
  public evaluateAndApplyCorrection(isAuthoritativeUpdate: boolean = false): CorrectionDecision | null {
    if (!this.target || !this.currentState) return null;

    // Guard: Wait for playback target to be ready before applying seek/play commands
    if (!this.target.isReady()) {
      if (this.target.setPlaybackRate && this.currentState.playbackRate) {
        this.target.setPlaybackRate(this.currentState.playbackRate);
      }
      const expectedPosition = this.calculateExpectedPosition();
      this.publishTelemetry('none', 0, expectedPosition, this.target.getCurrentTime());
      return null;
    }

    // For the host, local player is the authoritative source; ensure paused state and rate are respected
    if (this.isHost) {
      if (this.currentState.isPlaying && this.target.isPaused()) {
        const p = this.target.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } else if (!this.currentState.isPlaying && !this.target.isPaused()) {
        this.target.pause();
      }
      if (this.target.setPlaybackRate && this.currentState.playbackRate) {
        if (Math.abs(this.target.getPlaybackRate() - this.currentState.playbackRate) > 0.01) {
          this.target.setPlaybackRate(this.currentState.playbackRate);
        }
      }
      const curPos = this.target.getCurrentTime();
      this.publishTelemetry('none', 0, curPos, curPos);
      return { mode: 'none', playbackRate: this.target.getPlaybackRate(), driftMs: 0, shouldSeek: false };
    }

    const expectedPosition = this.calculateExpectedPosition();
    const currentPosition = this.target.getCurrentTime();
    const decision = this.driftController.evaluateDrift(currentPosition, expectedPosition);

    // 1. Play/Pause State Enforcement
    if (this.currentState.isPlaying && this.target.isPaused()) {
      const p = this.target.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } else if (!this.currentState.isPlaying && !this.target.isPaused()) {
      this.target.pause();
      this.target.seek(expectedPosition);
    }

    // 2. Drift Correction & Playback Rate Application
    const now = Date.now();
    const baseRate = this.currentState.playbackRate || 1.0;

    if (decision.shouldSeek) {
      // Hard seek: bypass cooldown for authoritative server state updates; enforce cooldown for periodic drift smoothing
      if (isAuthoritativeUpdate || now - this.lastHardSeekTime > this.HARD_SEEK_COOLDOWN_MS) {
        this.target.seek(expectedPosition);
        if (this.target.setPlaybackRate) {
          this.target.setPlaybackRate(baseRate);
        }
        this.lastHardSeekTime = now;
      }
    } else {
      // Apply rate: when paused, strictly enforce baseRate; when playing, apply micro/moderate drift adjustment to baseRate
      if (this.target.setPlaybackRate) {
        if (!this.currentState.isPlaying) {
          this.target.setPlaybackRate(baseRate);
        } else {
          this.target.setPlaybackRate(decision.playbackRate * baseRate);
        }
      }
    }

    this.publishTelemetry(decision.mode, decision.driftMs, expectedPosition, currentPosition);
    return decision;
  }

  private publishTelemetry(
    mode: 'none' | 'micro' | 'moderate' | 'hard_seek',
    driftMs: number,
    targetTime: number,
    currentTime: number
  ): void {
    if (this.onTelemetry) {
      this.onTelemetry({
        rtt: this.clockSync.getRtt(),
        clockOffset: this.clockSync.getClockOffset(),
        drift: Math.round(driftMs),
        correctionMode: mode,
        playbackRate: this.target?.getPlaybackRate() || 1.0,
        targetTime: Math.round(targetTime * 100) / 100,
        currentTime: Math.round(currentTime * 100) / 100,
        stateVersion: this.lastStateVersion,
      });
    }
  }

  public requestResync(): void {
    this.socket.emit('playback:request_sync', { roomCode: this.roomCode });
  }

  private startClockSyncPings(): void {
    // Initial burst
    this.socket.emit('sync_ping', { clientTime: Date.now() });

    // Periodic NTP clock sync ping every 5 seconds
    this.pingIntervalId = setInterval(() => {
      this.socket.emit('sync_ping', { clientTime: Date.now() });
    }, 5000);
  }

  private startSyncLoop(): void {
    // Continuous evaluation loop every 1000ms
    this.syncLoopIntervalId = setInterval(() => {
      this.evaluateAndApplyCorrection();
    }, 1000);

    // Periodic resync request from server every 30 seconds
    this.periodicResyncIntervalId = setInterval(() => {
      if (!this.isHost) {
        this.requestResync();
      }
    }, 30000);
  }

  public cleanup(): void {
    if (this.pingIntervalId) clearInterval(this.pingIntervalId);
    if (this.syncLoopIntervalId) clearInterval(this.syncLoopIntervalId);
    if (this.periodicResyncIntervalId) clearInterval(this.periodicResyncIntervalId);

    this.setPlaybackTarget(null);

    this.socket.off('sync_pong');
    this.socket.off('playback:state');
    this.socket.off('playback:rejected');
  }
}
