import { AbrQuality } from '../types';

export interface ThroughputSample {
  timestamp: number;
  bytes: number;
  durationMs: number;
  bps: number;
}

export class AbrController {
  private samples: ThroughputSample[] = [];
  private lastSwitchTime: number = 0;
  private currentQualityIndex: number = 0; // Default index: safe lowest rung
  private readonly cooldownMs: number = 4000; // 4 second hysteresis cooldown
  private readonly upswitchMargin: number = 1.4; // Require 40% margin above target bitrate
  private readonly defaultInitialBandwidthBps: number = 1500000; // Conservative 1.5 Mbps initial estimate
  private manualQuality: string | null = null;
  private playbackRate: number = 1.0;

  private qualities: AbrQuality[] = [
    { resolution: '360p', width: 640, height: 360, bitrate: 600000, label: '360p (LD)' },
    { resolution: '480p', width: 854, height: 480, bitrate: 1200000, label: '480p (SD)' },
    { resolution: '720p', width: 1280, height: 720, bitrate: 2500000, label: '720p (HD)' },
    { resolution: '1080p', width: 1920, height: 1080, bitrate: 4500000, label: '1080p (FHD)' },
  ];

  public recordSample(bytes: number, durationMs: number): void {
    if (durationMs <= 0 || bytes <= 0) return;
    const bps = (bytes * 8) / (durationMs / 1000);

    // If throughput plummets below 65% of the current moving average,
    // prune older high-bandwidth samples so the controller down-switches BEFORE buffer exhaustion
    const currentEst = this.getEstimatedBandwidthBps();
    if (this.samples.length >= 2) {
      if (bps < currentEst * 0.65) {
        this.samples = this.samples.slice(-1);
      } else if (bps > currentEst * 1.8) {
        // Upward surge: prune older low-bandwidth samples so recovery is responsive
        this.samples = this.samples.slice(-2);
      }
    }

    this.samples.push({
      timestamp: Date.now(),
      bytes,
      durationMs,
      bps,
    });

    // Keep last 10 samples for moving average
    if (this.samples.length > 10) {
      this.samples.shift();
    }
  }

  public getEstimatedBandwidthBps(): number {
    if (this.samples.length === 0) {
      return this.defaultInitialBandwidthBps;
    }
    const totalBps = this.samples.reduce((acc, s) => acc + s.bps, 0);
    return totalBps / this.samples.length;
  }

  public setPlaybackRate(rate: number): void {
    if (rate > 0) {
      this.playbackRate = rate;
    }
  }

  public getPlaybackRate(): number {
    return this.playbackRate;
  }

  public setManualQuality(quality: string | null): void {
    if (!quality || quality === 'auto') {
      this.manualQuality = null;
      return;
    }
    this.manualQuality = quality.toLowerCase();
    const idx = this.qualities.findIndex(
      (q) => q.resolution.toLowerCase() === this.manualQuality || q.label.toLowerCase().includes(this.manualQuality!)
    );
    if (idx !== -1) {
      this.currentQualityIndex = idx;
    }
  }

  public getManualQuality(): string | null {
    return this.manualQuality;
  }

  public isManualLocked(): boolean {
    return Boolean(this.manualQuality && this.manualQuality !== 'auto');
  }

  public setQualitiesFromBitrates(
    bitrates: { resolution: string; bitrate: number; height?: number; width?: number }[]
  ): void {
    if (bitrates.length > 0) {
      const mapped: AbrQuality[] = bitrates.map((b) => ({
        resolution: b.resolution,
        bitrate: b.bitrate,
        height: b.height,
        width: b.width,
        label: `${b.resolution.toUpperCase()}`,
      }));
      this.setQualities(mapped);
    }
  }

  public selectOptimalQuality(bufferDurationSec: number, playbackRate?: number): AbrQuality {
    if (playbackRate !== undefined && playbackRate > 0) {
      this.setPlaybackRate(playbackRate);
    }

    // 0. Manual Quality Lock overrides automatic decision
    if (this.isManualLocked() && this.manualQuality) {
      const lockedIdx = this.qualities.findIndex(
        (q) => q.resolution.toLowerCase() === this.manualQuality || q.label.toLowerCase().includes(this.manualQuality!)
      );
      if (lockedIdx !== -1) {
        this.currentQualityIndex = lockedIdx;
        return this.qualities[lockedIdx];
      }
    }

    const estimatedBps = this.getEstimatedBandwidthBps();
    const now = Date.now();
    const effectiveBitrateMultiplier = Math.max(0.5, this.playbackRate);
    const effectiveBufferSec = bufferDurationSec / Math.max(0.25, this.playbackRate);

    // 1. Emergency buffer defense (< 6 seconds effective) -> step down progressively
    if (effectiveBufferSec < 6 && this.currentQualityIndex > 0) {
      this.currentQualityIndex = Math.max(0, this.currentQualityIndex - 1);
      this.lastSwitchTime = now;
      return this.qualities[this.currentQualityIndex];
    }

    // 3. Bandwidth-based proactive down-switch:
    // If throughput falls below 90% of sustainable consumption rate, step down before buffer runs dry
    const currentQuality = this.qualities[this.currentQualityIndex];
    const currentRequiredBps = currentQuality.bitrate * effectiveBitrateMultiplier;
    if (this.currentQualityIndex > 0 && estimatedBps < currentRequiredBps * 0.9) {
      let targetIndex = 0;
      for (let i = this.currentQualityIndex - 1; i >= 0; i--) {
        const candidateRequiredBps = this.qualities[i].bitrate * effectiveBitrateMultiplier;
        if (estimatedBps >= candidateRequiredBps * 0.9 || i === 0) {
          targetIndex = i;
          break;
        }
      }
      this.currentQualityIndex = targetIndex;
      this.lastSwitchTime = now;
      return this.qualities[this.currentQualityIndex];
    }

    // 3. Conservative, Cautious up-switch:
    // - Requires healthy buffer (>= 6 seconds)
    // - Requires hysteresis cooldown (4 seconds)
    // - Requires at least 2 real throughput samples (does not jump before measuring)
    // - Requires 40% margin above target bitrate taking playback speed into account
    if (
      this.samples.length >= 2 &&
      now - this.lastSwitchTime > this.cooldownMs &&
      bufferDurationSec >= 6
    ) {
      const nextIndex = this.currentQualityIndex + 1;
      if (nextIndex < this.qualities.length) {
        const targetRequiredBps = this.qualities[nextIndex].bitrate * effectiveBitrateMultiplier;
        if (estimatedBps > targetRequiredBps * this.upswitchMargin) {
          this.currentQualityIndex = nextIndex;
          this.lastSwitchTime = now;
        }
      }
    }

    return this.qualities[this.currentQualityIndex];
  }

  public getCurrentQualityIndex(): number {
    return this.currentQualityIndex;
  }

  public getQualities(): AbrQuality[] {
    return [...this.qualities];
  }

  public setQualities(qualities: AbrQuality[]): void {
    if (qualities.length > 0) {
      // Keep sorted by bitrate ascending
      this.qualities = [...qualities].sort((a, b) => a.bitrate - b.bitrate);
      this.currentQualityIndex = Math.min(this.currentQualityIndex, this.qualities.length - 1);
    }
  }

  public reset(): void {
    this.samples = [];
    this.lastSwitchTime = 0;
    this.currentQualityIndex = 0;
    this.manualQuality = null;
    this.playbackRate = 1.0;
  }
}
