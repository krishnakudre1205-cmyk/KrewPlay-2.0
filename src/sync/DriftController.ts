export interface CorrectionDecision {
  mode: 'none' | 'micro' | 'moderate' | 'hard_seek';
  playbackRate: number;
  driftMs: number;
  shouldSeek: boolean;
}

export class DriftController {
  public evaluateDrift(localTimeSec: number, targetTimeSec: number): CorrectionDecision {
    const driftMs = (targetTimeSec - localTimeSec) * 1000;
    const absDrift = Math.abs(driftMs);

    if (absDrift < 250) {
      // Normal playback (<250ms drift)
      return { mode: 'none', playbackRate: 1.0, driftMs, shouldSeek: false };
    }

    if (absDrift >= 250 && absDrift < 500) {
      // Micro rate correction (250ms - 500ms)
      const rate = driftMs > 0 ? 1.05 : 0.95;
      return { mode: 'micro', playbackRate: rate, driftMs, shouldSeek: false };
    }

    if (absDrift >= 500 && absDrift <= 2000) {
      // Moderate progressive correction (500ms - 2000ms)
      const rate = driftMs > 0 ? 1.15 : 0.85;
      return { mode: 'moderate', playbackRate: rate, driftMs, shouldSeek: false };
    }

    // Hard seek (>2000ms drift)
    return { mode: 'hard_seek', playbackRate: 1.0, driftMs, shouldSeek: true };
  }
}
