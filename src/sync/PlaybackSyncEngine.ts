import { Socket } from 'socket.io-client';
import { ClockSync } from './ClockSync';
import { DriftController, CorrectionDecision } from './DriftController';
import { AuthoritativePlayerState, SyncTelemetryData } from '../types';

export interface PlaybackSyncEngineOptions {
  socket: Socket;
  roomCode: string;
  isHost: boolean;
  videoElement: HTMLVideoElement | null;
  onTelemetry?: (telemetry: SyncTelemetryData) => void;
  onStateUpdate?: (state: AuthoritativePlayerState) => void;
}

export class PlaybackSyncEngine {
  private socket: Socket;
  private roomCode: string;
  private isHost: boolean;
  private video: HTMLVideoElement | null = null;
  private clockSync: ClockSync;
  private driftController: DriftController;

  private currentState: AuthoritativePlayerState | null = null;
  private lastStateVersion: number = 0;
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
    this.video = options.videoElement;
    this.onTelemetry = options.onTelemetry;
    this.onStateUpdate = options.onStateUpdate;

    this.clockSync = new ClockSync();
    this.driftController = new DriftController();

    this.setupSocketListeners();
    this.startClockSyncPings();
    this.startSyncLoop();
  }

  public setVideoElement(video: HTMLVideoElement | null): void {
    this.video = video;
  }

  public setIsHost(isHost: boolean): void {
    this.isHost = isHost;
  }

  /**
   * Host sends authoritative command to server
   */
  public sendHostCommand(action: 'play' | 'pause' | 'seek' | 'rate', position?: number, rate?: number): void {
    if (!this.isHost) return;

    const currentPos = position !== undefined ? position : (this.video?.currentTime || 0);
    const currentRate = rate !== undefined ? rate : (this.video?.playbackRate || 1.0);

    this.socket.emit('playback:command', {
      roomCode: this.roomCode,
      action,
      position: currentPos,
      playbackRate: currentRate,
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
    // Monotonically increasing state version control - reject stale events
    if (state.stateVersion <= this.lastStateVersion) {
      console.debug(`[PlaybackSyncEngine] Stale state ignored (incoming v${state.stateVersion} <= current v${this.lastStateVersion})`);
      return;
    }

    this.lastStateVersion = state.stateVersion;
    this.currentState = state;

    if (this.onStateUpdate) {
      this.onStateUpdate(state);
    }

    // Apply immediate state correction
    this.evaluateAndApplyCorrection();
  }

  /**
   * Calculates expected position taking server time & transit latency into account
   */
  public calculateExpectedPosition(): number {
    if (!this.currentState) return this.video?.currentTime || 0;

    const serverNow = this.clockSync.getServerTime();
    let expected = this.currentState.position;

    if (this.currentState.isPlaying) {
      const elapsedSec = Math.max(0, (serverNow - this.currentState.serverTime) / 1000);
      expected += elapsedSec * this.currentState.playbackRate;
    }

    if (this.video && this.video.duration && !isNaN(this.video.duration)) {
      expected = Math.min(expected, this.video.duration);
    }

    return Math.max(0, expected);
  }

  /**
   * Evaluates drift against authoritative expected position and applies tiered correction
   */
  public evaluateAndApplyCorrection(): CorrectionDecision | null {
    if (!this.video || !this.currentState) return null;

    // For the host, local player is the authoritative source; only update telemetry
    if (this.isHost) {
      this.publishTelemetry('none', 0, this.video.currentTime, this.video.currentTime);
      return { mode: 'none', playbackRate: this.video.playbackRate, driftMs: 0, shouldSeek: false };
    }

    const expectedPosition = this.calculateExpectedPosition();
    const currentPosition = this.video.currentTime;
    const decision = this.driftController.evaluateDrift(currentPosition, expectedPosition);

    // 1. Play/Pause State Enforcement
    if (this.currentState.isPlaying && this.video.paused) {
      this.video.play().catch(() => {
        // Autoplay policy fallback
      });
    } else if (!this.currentState.isPlaying && !this.video.paused) {
      this.video.pause();
      this.video.currentTime = expectedPosition;
    }

    // 2. Drift Correction Application
    const now = Date.now();
    if (decision.shouldSeek) {
      // Hard seek for drift > 2s with cooldown
      if (now - this.lastHardSeekTime > this.HARD_SEEK_COOLDOWN_MS) {
        this.video.currentTime = expectedPosition;
        this.video.playbackRate = this.currentState.playbackRate;
        this.lastHardSeekTime = now;
      }
    } else {
      // Apply micro (250-500ms) or macro/moderate (500ms-2s) rate adjustment
      const baseRate = this.currentState.playbackRate || 1.0;
      this.video.playbackRate = decision.playbackRate * baseRate;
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
        playbackRate: this.video?.playbackRate || 1.0,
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

    this.socket.off('sync_pong');
    this.socket.off('playback:state');
    this.socket.off('playback:rejected');
  }
}
