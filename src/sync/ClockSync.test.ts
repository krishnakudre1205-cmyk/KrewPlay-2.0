import { describe, it, expect } from 'vitest';
import { ClockSync } from './ClockSync';

describe('ClockSync Engine', () => {
  it('calculates server clock offset correctly from RTT ping pong', () => {
    const clockSync = new ClockSync();
    
    // Client sends at 1000, Server processes at 1050, Client receives at 1100
    // RTT = 100ms. Offset = 1050 - (1000 + 50) = 0ms.
    clockSync.handlePong(1000, 1050, 1100);

    expect(clockSync.getRtt()).toBe(100);
    expect(clockSync.getClockOffset()).toBe(0);
  });

  it('selects lowest RTT sample for best accuracy', () => {
    const clockSync = new ClockSync();

    clockSync.handlePong(1000, 1200, 1400); // RTT = 400ms
    clockSync.handlePong(2000, 2050, 2100); // RTT = 100ms (best)

    expect(clockSync.getRtt()).toBe(100);
  });
});
