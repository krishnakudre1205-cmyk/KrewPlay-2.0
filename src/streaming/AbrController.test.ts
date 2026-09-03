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
});
