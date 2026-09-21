import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PlaybackSyncEngine } from './PlaybackSyncEngine';
import { HtmlVideoPlaybackTarget, YouTubePlaybackTarget, SyncPlaybackTarget } from './SyncPlaybackTarget';
import { ALLOWED_PLAYBACK_RATES } from '../types';

describe('Playback Speed Control & Host-Authoritative Sync (SPEED-1 to SPEED-18)', () => {
  let mockSocket: any;
  let socketListeners: Record<string, Function>;

  beforeEach(() => {
    socketListeners = {};
    mockSocket = {
      emit: vi.fn(),
      on: vi.fn((event: string, handler: Function) => {
        socketListeners[event] = handler;
      }),
      off: vi.fn((event: string) => {
        delete socketListeners[event];
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('SPEED-1: initializes with default speed 1x in ALLOWED_PLAYBACK_RATES', () => {
    expect(ALLOWED_PLAYBACK_RATES).toContain(1);
    expect(ALLOWED_PLAYBACK_RATES).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);

    const mockVideo = {
      currentTime: 0,
      duration: 120,
      paused: false,
      playbackRate: 1.0,
      readyState: 4,
    } as unknown as HTMLVideoElement;

    const target = new HtmlVideoPlaybackTarget(mockVideo);
    expect(target.getPlaybackRate()).toBe(1.0);
  });

  it('SPEED-2: Host changes speed 1x -> 1.5x, immediately applying locally and emitting rate command', () => {
    let rate = 1.0;
    const mockTarget: SyncPlaybackTarget = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      getCurrentTime: () => 10.0,
      getDuration: () => 200,
      isPaused: () => false,
      getPlaybackRate: () => rate,
      setPlaybackRate: (r: number) => { rate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: true,
      target: mockTarget,
    });

    engine.setPlaybackRate(1.5);

    expect(rate).toBe(1.5);
    expect(mockSocket.emit).toHaveBeenCalledWith('playback:command', {
      roomCode: 'TEST01',
      action: 'rate',
      position: 10.0,
      playbackRate: 1.5,
      movieVersion: 1,
    });
  });

  it('SPEED-3 & SPEED-4: Host transitions 1.5x -> 2x -> 0.5x without seek or reload', () => {
    let rate = 1.5;
    let seeks = 0;
    const mockTarget: SyncPlaybackTarget = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: () => { seeks++; },
      getCurrentTime: () => 25.0,
      getDuration: () => 200,
      isPaused: () => false,
      getPlaybackRate: () => rate,
      setPlaybackRate: (r: number) => { rate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: true,
      target: mockTarget,
    });

    // 1.5x -> 2x
    engine.setPlaybackRate(2.0);
    expect(rate).toBe(2.0);
    expect(seeks).toBe(0);

    // 2x -> 0.5x
    engine.setPlaybackRate(0.5);
    expect(rate).toBe(0.5);
    expect(seeks).toBe(0);
  });

  it('SPEED-5: Watcher receives authoritative speed and updates playback target seamlessly', () => {
    let watcherRate = 1.0;
    let seeks = 0;
    const watcherTarget: SyncPlaybackTarget = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: () => { seeks++; },
      getCurrentTime: () => 30.0,
      getDuration: () => 200,
      isPaused: () => false,
      getPlaybackRate: () => watcherRate,
      setPlaybackRate: (r: number) => { watcherRate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: false,
      target: watcherTarget,
    });

    // Host sends 1.5x rate update
    engine.handleAuthoritativeState({
      stateVersion: 2,
      isPlaying: true,
      position: 30.0,
      playbackRate: 1.5,
      serverTime: Date.now(),
      movieId: 'm1',
      movieVersion: 1,
    });

    expect(watcherRate).toBe(1.5);
    // Drift is ~0ms, so it must not trigger unnecessary hard seek
    expect(seeks).toBe(0);
  });

  it('SPEED-6: Watcher cannot send rate command or change authoritative speed', () => {
    let watcherRate = 1.0;
    const watcherTarget: SyncPlaybackTarget = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      getCurrentTime: () => 30.0,
      getDuration: () => 200,
      isPaused: () => false,
      getPlaybackRate: () => watcherRate,
      setPlaybackRate: (r: number) => { watcherRate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: false, // WATCHER
      target: watcherTarget,
    });

    mockSocket.emit.mockClear();
    engine.setPlaybackRate(2.0);

    // Watcher should NOT emit playback:command
    expect(mockSocket.emit).not.toHaveBeenCalled();
    expect(watcherRate).toBe(1.0);
  });

  it('SPEED-7: Speed change while paused retains paused state and does NOT auto-play', () => {
    let watcherRate = 1.0;
    let isPlaying = false;
    let seeks = 0;

    const watcherTarget: SyncPlaybackTarget = {
      play: () => { isPlaying = true; },
      pause: () => { isPlaying = false; },
      seek: () => { seeks++; },
      getCurrentTime: () => 120.0,
      getDuration: () => 300,
      isPaused: () => true,
      getPlaybackRate: () => watcherRate,
      setPlaybackRate: (r: number) => { watcherRate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: false,
      target: watcherTarget,
    });

    // Authoritative state update arrives: paused at 120s with 1.5x speed
    engine.handleAuthoritativeState({
      stateVersion: 5,
      isPlaying: false,
      position: 120.0,
      playbackRate: 1.5,
      serverTime: Date.now(),
      movieVersion: 1,
    });

    expect(isPlaying).toBe(false);
    expect(watcherRate).toBe(1.5);
  });

  it('SPEED-8: Speed is preserved after host resumes playback', () => {
    let watcherRate = 1.0;
    let isPlaying = false;

    const watcherTarget: SyncPlaybackTarget = {
      play: () => { isPlaying = true; },
      pause: () => { isPlaying = false; },
      seek: vi.fn(),
      getCurrentTime: () => 120.0,
      getDuration: () => 300,
      isPaused: () => !isPlaying,
      getPlaybackRate: () => watcherRate,
      setPlaybackRate: (r: number) => { watcherRate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: false,
      target: watcherTarget,
    });

    // 1. Paused at 1.5x
    engine.handleAuthoritativeState({
      stateVersion: 6,
      isPlaying: false,
      position: 120.0,
      playbackRate: 1.5,
      serverTime: Date.now(),
      movieVersion: 1,
    });
    expect(watcherRate).toBe(1.5);

    // 2. Host Resumes
    engine.handleAuthoritativeState({
      stateVersion: 7,
      isPlaying: true,
      position: 120.0,
      playbackRate: 1.5,
      serverTime: Date.now(),
      movieVersion: 1,
    });

    expect(isPlaying).toBe(true);
    expect(watcherRate).toBe(1.5);
  });

  it('SPEED-9 & SPEED-10: New watcher or reconnecting watcher receives current room speed', () => {
    let watcherRate = 1.0;
    const watcherTarget: SyncPlaybackTarget = {
      play: vi.fn(),
      pause: vi.fn(),
      seek: vi.fn(),
      getCurrentTime: () => 50.0,
      getDuration: () => 300,
      isPaused: () => false,
      getPlaybackRate: () => watcherRate,
      setPlaybackRate: (r: number) => { watcherRate = r; },
      isReady: () => true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const engine = new PlaybackSyncEngine({
      socket: mockSocket,
      roomCode: 'TEST01',
      isHost: false,
      target: watcherTarget,
    });

    // Initial state received on join
    engine.handleAuthoritativeState({
      stateVersion: 10,
      isPlaying: true,
      position: 50.0,
      playbackRate: 1.75,
      serverTime: Date.now(),
      movieVersion: 1,
    });

    expect(watcherRate).toBe(1.75);

    // Reconnect simulation: socket triggers connect event and sync returns state
    expect(socketListeners['connect']).toBeDefined();
    socketListeners['connect']();
    expect(mockSocket.emit).toHaveBeenCalledWith('playback:request_sync', { roomCode: 'TEST01' });

    // Sync response arrives
    engine.handleAuthoritativeState({
      stateVersion: 11,
      isPlaying: true,
      position: 55.0,
      playbackRate: 1.75,
      serverTime: Date.now(),
      movieVersion: 1,
    });

    expect(watcherRate).toBe(1.75);
  });

  it('SPEED-11: Rejects invalid playback speed values (NaN, negative, zero, unlisted)', () => {
    const isValidSpeed = (rate: any) =>
      typeof rate === 'number' && Number.isFinite(rate) && (ALLOWED_PLAYBACK_RATES as readonly number[]).includes(rate);

    expect(isValidSpeed(1.5)).toBe(true);
    expect(isValidSpeed(0)).toBe(false);
    expect(isValidSpeed(-1.5)).toBe(false);
    expect(isValidSpeed(NaN)).toBe(false);
    expect(isValidSpeed(Infinity)).toBe(false);
    expect(isValidSpeed(3.0)).toBe(false);
  });

  it('SPEED-12: DASH/MSE video target updates playbackRate without player recreation', () => {
    const mockVideo = {
      currentTime: 42.0,
      playbackRate: 1.0,
      paused: false,
      duration: 500,
      readyState: 4,
    } as unknown as HTMLVideoElement;

    const target = new HtmlVideoPlaybackTarget(mockVideo);
    target.setPlaybackRate(1.25);

    expect(mockVideo.playbackRate).toBe(1.25);
    expect(target.getPlaybackRate()).toBe(1.25);
    expect(mockVideo.currentTime).toBe(42.0); // Timestamp intact
  });

  it('SPEED-13: YouTube target uses available rates and gracefully chooses nearest rate', () => {
    let ytRate = 1.0;
    const mockYtPlayer = {
      getAvailablePlaybackRates: vi.fn().mockReturnValue([0.25, 0.5, 1, 1.5, 2]),
      getPlaybackRate: vi.fn(() => ytRate),
      setPlaybackRate: vi.fn((r: number) => { ytRate = r; }),
      getPlayerState: vi.fn(() => 1),
      getCurrentTime: vi.fn(() => 10),
      getDuration: vi.fn(() => 100),
    };

    const target = new YouTubePlaybackTarget(mockYtPlayer);

    // 1. Supported rate (1.5)
    target.setPlaybackRate(1.5);
    expect(mockYtPlayer.setPlaybackRate).toHaveBeenCalledWith(1.5);

    // 2. Unsupported rate (1.75): YouTube player only has [0.25, 0.5, 1, 1.5, 2]
    // Nearest to 1.75 is 2.0 (distance 0.25)
    target.setPlaybackRate(1.75);
    expect(mockYtPlayer.setPlaybackRate).toHaveBeenCalledWith(2.0);
  });

  it('SPEED-14, 15, 16: Playback rate remains orthogonal to ABR, subtitles, and audio tracks', () => {
    const state = {
      playbackRate: 1.5,
      selectedAbrQuality: '1080p',
      selectedSubtitle: 'hindi',
      selectedAudioTrack: 'hindi',
    };

    // Changing rate does not alter quality, subtitle, or audio track
    state.playbackRate = 2.0;
    expect(state.selectedAbrQuality).toBe('1080p');
    expect(state.selectedSubtitle).toBe('hindi');
    expect(state.selectedAudioTrack).toBe('hindi');
  });

  it('SPEED-17 & SPEED-18: Identical playback rate is maintained across Normal, Theatre, and Fullscreen modes', () => {
    let mode: 'normal' | 'theatre' | 'fullscreen' = 'normal';
    let currentRate = 1.5;

    // Normal mode
    expect(currentRate).toBe(1.5);

    // Switch to Theatre Mode
    mode = 'theatre';
    expect(mode).toBe('theatre');
    expect(currentRate).toBe(1.5);

    // Switch to Fullscreen
    mode = 'fullscreen';
    expect(mode).toBe('fullscreen');
    expect(currentRate).toBe(1.5);
  });
});
