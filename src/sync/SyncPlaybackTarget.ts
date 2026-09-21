/**
 * Playback Controller Abstraction for KrewPlay 2.0
 * Decouples synchronization from HTMLVideoElement to cleanly support
 * both HTML5 video (DASH / MSE / MP4) and YouTube IFrame Player API.
 */

export interface SyncPlaybackTarget {
  play(): Promise<void> | void;
  pause(): void;
  seek(time: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  isPaused(): boolean;
  getPlaybackRate(): number;
  setPlaybackRate?(rate: number): void;
  getAvailablePlaybackRates?(): number[];
  isReady(): boolean;
  addEventListener(event: string, listener: (...args: any[]) => void): void;
  removeEventListener(event: string, listener: (...args: any[]) => void): void;
}

/**
 * Native HTML5 Video Element wrapper
 */
export class HtmlVideoPlaybackTarget implements SyncPlaybackTarget {
  constructor(public readonly video: HTMLVideoElement) {}

  public play(): Promise<void> | void {
    if (this.video && this.video.paused) {
      return this.video.play().catch((err) => {
        console.warn('[HtmlVideoPlaybackTarget] Play failed:', err);
      });
    }
  }

  public pause(): void {
    if (this.video && !this.video.paused) {
      this.video.pause();
    }
  }

  public seek(time: number): void {
    if (this.video) {
      this.video.currentTime = time;
    }
  }

  public getCurrentTime(): number {
    return this.video?.currentTime || 0;
  }

  public getDuration(): number {
    return this.video?.duration || 0;
  }

  public isPaused(): boolean {
    return this.video ? this.video.paused : true;
  }

  public getPlaybackRate(): number {
    return this.video?.playbackRate || 1.0;
  }

  public setPlaybackRate(rate: number): void {
    if (this.video) {
      this.video.playbackRate = rate;
    }
  }

  public isReady(): boolean {
    if (!this.video) return false;
    if (typeof this.video.readyState === 'number') {
      return this.video.readyState >= 1;
    }
    return true;
  }

  public addEventListener(event: string, listener: (...args: any[]) => void): void {
    if (this.video && typeof this.video.addEventListener === 'function') {
      this.video.addEventListener(event, listener);
    }
  }

  public removeEventListener(event: string, listener: (...args: any[]) => void): void {
    if (this.video && typeof this.video.removeEventListener === 'function') {
      this.video.removeEventListener(event, listener);
    }
  }
}

/**
 * YouTube IFrame Player API Target
 */
export class YouTubePlaybackTarget implements SyncPlaybackTarget {
  private player: any = null;
  private isPlayerReady: boolean = false;
  private listeners: Map<string, Set<(...args: any[]) => void>> = new Map();
  private timePollInterval: any = null;
  private lastTime: number = 0;
  private lastState: number = -1; // YT.PlayerState: -1 = unstarted, 0 = ended, 1 = playing, 2 = paused, 3 = buffering, 5 = cued
  private pendingSeekTime: number | null = null;
  private pendingSeekExpiry: number = 0;

  constructor(player?: any) {
    if (player) {
      this.setPlayer(player);
    }
  }

  public setPlayer(player: any): void {
    this.player = player;
    if (player && typeof player.getPlayerState === 'function') {
      this.isPlayerReady = true;
      this.startTimePolling();
      this.emit('loadedmetadata');
      this.emit('canplay');
    }
  }

  public markReady(): void {
    this.isPlayerReady = true;
    this.startTimePolling();
    this.emit('loadedmetadata');
    this.emit('canplay');
  }

  public play(): Promise<void> | void {
    if (this.player && typeof this.player.playVideo === 'function') {
      try {
        this.player.playVideo();
      } catch (err) {
        console.warn('[YouTubePlaybackTarget] playVideo failed:', err);
      }
    }
  }

  public pause(): void {
    if (this.player && typeof this.player.pauseVideo === 'function') {
      try {
        this.player.pauseVideo();
      } catch (err) {
        console.warn('[YouTubePlaybackTarget] pauseVideo failed:', err);
      }
    }
  }

  public seek(time: number): void {
    this.lastTime = time;
    this.pendingSeekTime = time;
    this.pendingSeekExpiry = Date.now() + 4000;
    if (this.player && typeof this.player.seekTo === 'function') {
      try {
        this.player.seekTo(time, true);
        this.emit('seeked', time);
      } catch (err) {
        console.warn('[YouTubePlaybackTarget] seekTo failed:', err);
      }
    }
  }

  public getCurrentTime(): number {
    if (this.player && typeof this.player.getCurrentTime === 'function') {
      try {
        const time = this.player.getCurrentTime();
        if (typeof time === 'number' && !isNaN(time)) {
          if (this.pendingSeekTime !== null) {
            if (Math.abs(time - this.pendingSeekTime) < 1.5 || Date.now() > this.pendingSeekExpiry) {
              this.pendingSeekTime = null;
              this.lastTime = time;
              return time;
            }
            return this.pendingSeekTime;
          }
          this.lastTime = time;
          return time;
        }
      } catch {}
    }
    return this.pendingSeekTime !== null ? this.pendingSeekTime : this.lastTime;
  }

  private lastDuration: number = 0;

  public getDuration(): number {
    if (this.player && typeof this.player.getDuration === 'function') {
      try {
        const d = this.player.getDuration();
        if (typeof d === 'number' && !isNaN(d) && d > 0) {
          this.lastDuration = d;
          return d;
        }
      } catch {}
    }
    return this.lastDuration || 0;
  }

  public isPaused(): boolean {
    if (this.player && typeof this.player.getPlayerState === 'function') {
      try {
        const state = this.player.getPlayerState();
        // 1 = PLAYING, 3 = BUFFERING
        return state !== 1 && state !== 3;
      } catch {}
    }
    return true;
  }

  public getPlaybackRate(): number {
    if (this.player && typeof this.player.getPlaybackRate === 'function') {
      try {
        const r = this.player.getPlaybackRate();
        if (typeof r === 'number' && !isNaN(r)) return r;
      } catch {}
    }
    return 1.0;
  }

  public getAvailablePlaybackRates(): number[] {
    if (this.player && typeof this.player.getAvailablePlaybackRates === 'function') {
      try {
        const rates = this.player.getAvailablePlaybackRates();
        if (Array.isArray(rates) && rates.length > 0) return rates;
      } catch {}
    }
    return [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  }

  public setPlaybackRate(rate: number): void {
    if (this.player && typeof this.player.setPlaybackRate === 'function') {
      try {
        const available = this.getAvailablePlaybackRates();
        let targetRate = rate;
        if (!available.includes(rate)) {
          // Gracefully select nearest supported rate
          targetRate = available.reduce((prev, curr) =>
            Math.abs(curr - rate) <= Math.abs(prev - rate) ? curr : prev
          );
        }
        this.player.setPlaybackRate(targetRate);
      } catch (err) {
        console.warn('[YouTubePlaybackTarget] setPlaybackRate failed:', err);
      }
    }
  }

  public isReady(): boolean {
    return this.isPlayerReady && !!this.player && typeof this.player.getCurrentTime === 'function';
  }

  public getPlayerState(): number {
    return this.lastState;
  }

  public handlePlayerStateChange(state: number): void {
    this.lastState = state;
    if (state === 1) {
      // PLAYING
      this.pendingSeekTime = null;
      this.emit('play');
    } else if (state === 2) {
      // PAUSED
      this.emit('pause');
    } else if (state === 0) {
      // ENDED
      this.pendingSeekTime = null;
      this.emit('ended');
    }
  }

  public addEventListener(event: string, listener: (...args: any[]) => void): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(listener);
  }

  public removeEventListener(event: string, listener: (...args: any[]) => void): void {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(listener);
    }
  }

  private emit(event: string, ...args: any[]): void {
    const set = this.listeners.get(event);
    if (set) {
      set.forEach((fn) => {
        try {
          fn(...args);
        } catch (e) {
          console.error(`[YouTubePlaybackTarget] Error in ${event} listener:`, e);
        }
      });
    }
  }

  private startTimePolling(): void {
    if (this.timePollInterval) return;
    this.timePollInterval = setInterval(() => {
      const cur = this.getCurrentTime();
      this.emit('timeupdate', cur);
    }, 250);
  }

  public cleanup(): void {
    if (this.timePollInterval) {
      clearInterval(this.timePollInterval);
      this.timePollInterval = null;
    }
    this.listeners.clear();
    this.player = null;
    this.isPlayerReady = false;
  }
}
