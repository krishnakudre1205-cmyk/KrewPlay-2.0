import { describe, it, expect, vi } from 'vitest';
import { DashPlaybackAdapter } from './DashPlaybackAdapter';
import { UploadedMovieSource } from '../sources/UploadedMovieSource';

vi.mock('dashjs', () => {
  const mockPlayer = {
    updateSettings: vi.fn(),
    on: vi.fn(),
    initialize: vi.fn(),
    getBitrateInfoListFor: () => [
      { qualityIndex: 0, bitrate: 600000, height: 360 },
      { qualityIndex: 1, bitrate: 2500000, height: 720 },
    ],
    setQualityFor: vi.fn(),
    reset: vi.fn(),
  };

  const mpFunc = () => ({
    create: () => mockPlayer,
  });
  (mpFunc as any).events = { FRAGMENT_LOADING_COMPLETED: 'fragmentLoadingCompleted' };

  return {
    default: {
      MediaPlayer: mpFunc,
    },
  };
});

describe('Sub-Phase 2: DashPlaybackAdapter & KrewPlay ABR Integration', () => {
  it('handles fallback cleanly when movie source is ready_original_only', () => {
    const adapter = new DashPlaybackAdapter();
    const source = new UploadedMovieSource(
      'm1',
      'Test Original',
      'http://localhost:5000/storage/orig.mp4',
      null,
      'ready_original_only'
    );

    const mockVideo = {} as HTMLVideoElement;
    const initialized = adapter.initialize(source, mockVideo);

    expect(initialized).toBe(false);
    expect(adapter.getIsMseActive()).toBe(false);
  });

  it('initializes dash.js MSE player when source is ready_adaptive', () => {
    const adapter = new DashPlaybackAdapter();
    const source = new UploadedMovieSource(
      'm2',
      'Test Adaptive',
      'http://localhost:5000/storage/orig.mp4',
      'http://localhost:5000/storage/m2/manifest.mpd',
      'ready_adaptive'
    );

    const mockVideo = {} as HTMLVideoElement;
    const initialized = adapter.initialize(source, mockVideo);

    expect(initialized).toBe(true);
    expect(adapter.getIsMseActive()).toBe(true);

    // Verify KrewPlay ABR decision delegation
    adapter.updateQualityFromKrewPlayAbr(20);

    adapter.cleanup();
    expect(adapter.getIsMseActive()).toBe(false);
  });
});
