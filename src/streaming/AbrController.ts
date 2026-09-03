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
  private currentQualityIndex: number = 0; // Default index (auto)
  private readonly cooldownMs: number = 10000; // 10 second hysteresis cooldown
  private readonly upswitchMargin: number = 1.4; // Require 40% margin above target bitrate

  private qualities: AbrQuality[] = [
    { resolution: '360p', bitrate: 600000, label: '360p (LD)' },
    { resolution: '480p', bitrate: 1200000, label: '480p (SD)' },
    { resolution: '720p', bitrate: 2500000, label: '720p (HD)' },
    { resolution: '1080p', bitrate: 4500000, label: '1080p (FHD)' },
  ];

  public recordSample(bytes: number, durationMs: number): void {
    if (durationMs <= 0) return;
    const bps = (bytes * 8) / (durationMs / 1000);
    this.samples.push({
      timestamp: Date.now(),
      bytes,
      durationMs,
      bps,
    });

    // Keep last 10 samples
    if (this.samples.length > 10) {
      this.samples.shift();
    }
  }

  public getEstimatedBandwidthBps(): number {
    if (this.samples.length === 0) return 5000000; // Default optimistic 5 Mbps
    const totalBps = this.samples.reduce((acc, s) => acc + s.bps, 0);
    return totalBps / this.samples.length;
  }

  public selectOptimalQuality(bufferDurationSec: number): AbrQuality {
    const estimatedBps = this.getEstimatedBandwidthBps();
    const now = Date.now();

    // Emergency switch down if buffer is starving (< 5 seconds)
    if (bufferDurationSec < 5 && this.currentQualityIndex > 0) {
      this.currentQualityIndex = Math.max(0, this.currentQualityIndex - 1);
      this.lastSwitchTime = now;
      return this.qualities[this.currentQualityIndex];
    }

    // Cautious up-switch with hysteresis cooldown
    if (now - this.lastSwitchTime > this.cooldownMs && bufferDurationSec > 15) {
      const nextIndex = this.currentQualityIndex + 1;
      if (nextIndex < this.qualities.length) {
        const targetBitrate = this.qualities[nextIndex].bitrate;
        if (estimatedBps > targetBitrate * this.upswitchMargin) {
          this.currentQualityIndex = nextIndex;
          this.lastSwitchTime = now;
        }
      }
    }

    return this.qualities[this.currentQualityIndex];
  }
}
