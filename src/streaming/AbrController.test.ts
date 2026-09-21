import { describe, it, expect } from 'vitest';
import { AbrController } from './AbrController';

describe('AbrController Decision Engine', () => {
  it('downgrades quality immediately when buffer is starving (<5s)', () => {
    const abr = new AbrController();
    
    // Simulate initial high bandwidth sample
    abr.recordSample(5000000, 1000); // 40 Mbps
    
    // Buffer starving at 3 seconds
    const quality = abr.selectOptimalQuality(3);
    expect(quality.resolution).toBe('360p');
  });

  it('calculates average throughput correctly from recorded samples', () => {
    const abr = new AbrController();
    
    abr.recordSample(1000000, 1000); // 8 Mbps
    abr.recordSample(500000, 1000);  // 4 Mbps

    expect(abr.getEstimatedBandwidthBps()).toBe(6000000); // 6 Mbps average
  });

  it('adjusts effective buffer calculation based on playback speed', () => {
    const abr = new AbrController();
    // Record healthy 10 Mbps bandwidth sample so bandwidth doesn't proactively downswitch
    abr.recordSample(1250000, 1000);
    abr.setManualQuality('720p');
    abr.setManualQuality(null); // Unlocks manual lock; currentQualityIndex remains at 720p

    // Buffer is 6s. At 1.0x, effective buffer is 6s / 1 = 6s >= 5s starvation threshold -> stays at 720p
    const q1x = abr.selectOptimalQuality(6, 1.0);
    expect(q1x.resolution).toBe('720p');

    // Buffer is 6s. At 2.0x playback speed, effective buffer is 6 / 2 = 3s < 5s starvation threshold
    // AbrController immediately drops down from 720p to prevent freezing!
    const q2x = abr.selectOptimalQuality(6, 2.0);
    expect(q2x.resolution).not.toBe('720p');
  });

  it('initializes dynamic quality ladder from DASH bitrate info list', () => {
    const abr = new AbrController();
    abr.setQualitiesFromBitrates([
      { resolution: '360p', bitrate: 600000, height: 360 },
      { resolution: '720p', bitrate: 2500000, height: 720 },
      { resolution: '1080p', bitrate: 5000000, height: 1080 },
    ]);

    const ladder = abr.getQualities();
    expect(ladder).toHaveLength(3);
    expect(ladder[0].resolution).toBe('360p');
    expect(ladder[1].resolution).toBe('720p');
    expect(ladder[2].resolution).toBe('1080p');
  });
});

