import { describe, it, expect } from 'vitest';
import { DriftController } from './DriftController';

describe('DriftController Matrix', () => {
  const driftCtrl = new DriftController();

  it('returns mode none for drift under 250ms', () => {
    const decision = driftCtrl.evaluateDrift(10.0, 10.15); // 150ms drift
    expect(decision.mode).toBe('none');
    expect(decision.playbackRate).toBe(1.0);
    expect(decision.shouldSeek).toBe(false);
  });

  it('returns micro rate adjustment for drift between 250ms and 500ms', () => {
    const decisionBehind = driftCtrl.evaluateDrift(10.0, 10.35); // 350ms behind
    expect(decisionBehind.mode).toBe('micro');
    expect(decisionBehind.playbackRate).toBe(1.05);

    const decisionAhead = driftCtrl.evaluateDrift(10.35, 10.0); // 350ms ahead
    expect(decisionAhead.mode).toBe('micro');
    expect(decisionAhead.playbackRate).toBe(0.95);
  });

  it('returns moderate progressive adjustment for drift between 500ms and 2000ms', () => {
    const decision = driftCtrl.evaluateDrift(10.0, 11.2); // 1200ms behind
    expect(decision.mode).toBe('moderate');
    expect(decision.playbackRate).toBe(1.15);
  });

  it('triggers hard seek for drift exceeding 2000ms', () => {
    const decision = driftCtrl.evaluateDrift(10.0, 15.0); // 5000ms behind
    expect(decision.mode).toBe('hard_seek');
    expect(decision.shouldSeek).toBe(true);
  });
});
