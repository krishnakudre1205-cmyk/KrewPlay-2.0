import { describe, it, expect, vi } from 'vitest';
import { DashPlaybackAdapter } from './DashPlaybackAdapter';
import { UploadedMovieSource } from '../sources/UploadedMovieSource';

vi.mock('dashjs', () => {
  let currentAudioTrack: any = { id: '0', lang: 'eng', codec: 'mp4a.40.2' };
  const audioTracks = [
    { id: '0', lang: 'eng', codec: 'mp4a.40.2', labels: [{ text: 'English' }] },
    { id: '1', lang: 'hin', codec: 'mp4a.40.2', labels: [{ text: 'Hindi' }] },
  ];

  const mockPlayer = {
    updateSettings: vi.fn(),
    on: vi.fn(),
    initialize: vi.fn(),
    getBitrateInfoListFor: () => [
      { qualityIndex: 0, bitrate: 600000, height: 360 },
      { qualityIndex: 1, bitrate: 2500000, height: 720 },
    ],
    setQualityFor: vi.fn(),
    getQualityFor: vi.fn(() => 0),
    getTracksFor: (type: string) => (type === 'audio' ? audioTracks : []),
    getCurrentTrackFor: (type: string) => (type === 'audio' ? currentAudioTrack : null),
    setCurrentTrack: vi.fn((t: any) => {
      currentAudioTrack = t;
    }),
    reset: vi.fn(),
  };

  const mpFunc = () => ({
    create: () => mockPlayer,
  });
  (mpFunc as any).events = {
    FRAGMENT_LOADING_COMPLETED: 'fragmentLoadingCompleted',
    STREAM_INITIALIZED: 'streamInitialized',
    TRACK_CHANGE_RENDERED: 'trackChangeRendered',
  };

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

    // Verify audio track discovery
    const audioTracks = adapter.getAudioTracks();
    expect(audioTracks).toHaveLength(2);
    expect(audioTracks[0].label).toBe('English');
    expect(audioTracks[0].language).toBe('en');
    expect(audioTracks[1].label).toBe('Hindi');
    expect(audioTracks[1].language).toBe('hi');

    // Verify audio track selection
    const switched = adapter.selectAudioTrack('hin');
    expect(switched).toBe(true);
    expect(adapter.getCurrentAudioTrack()?.language).toBe('hi');

    // Verify Available Qualities Discovery
    const qualities = adapter.getAvailableQualities();
    expect(qualities).toHaveLength(2);
    expect(qualities[0].resolution).toBe('360p');
    expect(qualities[1].resolution).toBe('720p');

    // Verify Manual Quality Selection & Locking
    adapter.selectQuality('720p');
    expect(adapter.getCurrentQuality()?.resolution).toBe('720p');

    // With manual lock, updateQualityFromKrewPlayAbr will NOT downgrade to 360p despite low buffer
    adapter.updateQualityFromKrewPlayAbr(2, 2.0);
    expect(adapter.getCurrentQuality()?.resolution).toBe('720p');

    // Unlock back to 'auto'
    adapter.selectQuality('auto');
    // Low buffer drops from 720p down to 480p
    adapter.updateQualityFromKrewPlayAbr(2, 2.0);
    expect(adapter.getCurrentQuality()?.resolution).toBe('480p');
    // Continued starvation drops to 360p
    adapter.updateQualityFromKrewPlayAbr(2, 2.0);
    expect(adapter.getCurrentQuality()?.resolution).toBe('360p');

    adapter.cleanup();
    expect(adapter.getIsMseActive()).toBe(false);
  });
});
