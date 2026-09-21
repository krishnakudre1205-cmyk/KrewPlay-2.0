import { describe, it, expect, vi } from 'vitest';
import { PlaybackSyncEngine } from './PlaybackSyncEngine';
import { YouTubePlaybackTarget } from './SyncPlaybackTarget';
import { AuthoritativePlayerState } from '../types';

describe('Sub-Phase 4B: PlaybackSyncEngine & Drift Correction', () => {
  const createMockSocket = () => ({
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
  });

  const createMockVideo = (currentTime = 10, paused = false, playbackRate = 1.0) => {
    return {
      currentTime,
      paused,
      playbackRate,
      duration: 1000,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;
  };

  it('rejects stale incoming authoritative states with version <= current version', () => {
    const mockSocket = createMockSocket();
    const mockVideo = createMockVideo();
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: mockVideo,
    });

    const stateV2: AuthoritativePlayerState = {
      stateVersion: 2,
      isPlaying: true,
      position: 20,
      playbackRate: 1.0,
      serverTime: Date.now(),
    };

    engine.handleAuthoritativeState(stateV2);
    expect(engine.calculateExpectedPosition()).toBeGreaterThanOrEqual(20);

    // Stale State V1 (should be rejected)
    const stateV1: AuthoritativePlayerState = {
      stateVersion: 1,
      isPlaying: false,
      position: 5,
      playbackRate: 1.0,
      serverTime: Date.now(),
    };

    engine.handleAuthoritativeState(stateV1);
    // Position should NOT have jumped back to 5
    expect(engine.calculateExpectedPosition()).toBeGreaterThanOrEqual(20);

    engine.cleanup();
  });

  it('calculates expected position compensating for transit latency and elapsed server time', () => {
    const mockSocket = createMockSocket();
    const mockVideo = createMockVideo();
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: mockVideo,
    });

    // 2 seconds ago, the server recorded position 50.0 at 1.0x speed
    const pastServerTime = Date.now() - 2000;
    const state: AuthoritativePlayerState = {
      stateVersion: 10,
      isPlaying: true,
      position: 50.0,
      playbackRate: 1.0,
      serverTime: pastServerTime,
    };

    engine.handleAuthoritativeState(state);
    const expected = engine.calculateExpectedPosition();

    // Expected position should be approximately 52.0 (50.0 + 2.0s elapsed)
    expect(expected).toBeGreaterThanOrEqual(51.9);
    expect(expected).toBeLessThanOrEqual(52.5);

    engine.cleanup();
  });

  it('evaluates drift and applies correct tiered mode', () => {
    const mockSocket = createMockSocket();

    // Test Case 1: Drift < 250ms -> None
    const video1 = createMockVideo(50.0);
    const engine1 = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video1,
    });
    engine1.handleAuthoritativeState({
      stateVersion: 1,
      isPlaying: true,
      position: 50.1, // 100ms drift
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    const decision1 = engine1.evaluateAndApplyCorrection();
    expect(decision1?.mode).toBe('none');
    expect(video1.playbackRate).toBe(1.0);
    engine1.cleanup();

    // Test Case 2: Drift 250ms - 500ms -> Micro (1.05x or 0.95x)
    const video2 = createMockVideo(50.0);
    const engine2 = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video2,
    });
    engine2.handleAuthoritativeState({
      stateVersion: 2,
      isPlaying: true,
      position: 50.35, // 350ms drift
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    const decision2 = engine2.evaluateAndApplyCorrection();
    expect(decision2?.mode).toBe('micro');
    expect(video2.playbackRate).toBe(1.05);
    engine2.cleanup();

    // Test Case 3: Drift 500ms - 2000ms -> Moderate (1.15x or 0.85x)
    const video3 = createMockVideo(50.0);
    const engine3 = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video3,
    });
    engine3.handleAuthoritativeState({
      stateVersion: 3,
      isPlaying: true,
      position: 51.2, // 1200ms drift
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    const decision3 = engine3.evaluateAndApplyCorrection();
    expect(decision3?.mode).toBe('moderate');
    expect(video3.playbackRate).toBe(1.15);
    engine3.cleanup();

    // Test Case 4: Drift > 2000ms -> Hard Seek
    const video4 = createMockVideo(50.0);
    const engine4 = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video4,
    });
    engine4.handleAuthoritativeState({
      stateVersion: 4,
      isPlaying: true,
      position: 65.0, // 15 seconds drift
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    // handleAuthoritativeState immediately applies correction; for >2s drift it performs a hard seek
    expect(video4.currentTime).toBeGreaterThanOrEqual(64.9);
    engine4.cleanup();
  });

  it('bypasses hard seek cooldown on consecutive authoritative stateVersion updates', () => {
    const mockSocket = createMockSocket();
    const video = createMockVideo(10.0);
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video,
    });

    // First authoritative state: seek to 60s
    engine.handleAuthoritativeState({
      stateVersion: 1,
      isPlaying: true,
      position: 60.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    expect(video.currentTime).toBeGreaterThanOrEqual(59.9);

    // Second authoritative state arrives quickly (within 200ms): seek to 120s
    engine.handleAuthoritativeState({
      stateVersion: 2,
      isPlaying: true,
      position: 120.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    // Must NOT be blocked by 1000ms cooldown because it is a new authoritative stateVersion
    expect(video.currentTime).toBeGreaterThanOrEqual(119.9);

    // Third authoritative state: seek back to 30s
    engine.handleAuthoritativeState({
      stateVersion: 3,
      isPlaying: true,
      position: 30.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
    });
    expect(video.currentTime).toBeGreaterThanOrEqual(29.9);
    expect(video.currentTime).toBeLessThanOrEqual(30.5);

    engine.cleanup();
  });

  it('updates local video.currentTime and emits authoritative command when host calls seek()', () => {
    const mockSocket = createMockSocket();
    const video = createMockVideo(5.0);
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: true,
      videoElement: video,
    });

    engine.seek(60.0);

    expect(video.currentTime).toBe(60.0);
    expect(mockSocket.emit).toHaveBeenCalledWith('playback:command', {
      roomCode: 'TEST01',
      action: 'seek',
      position: 60.0,
      playbackRate: 1.0,
      movieVersion: 1,
    });

    engine.cleanup();
  });

  it('drops incoming authoritative state if movieVersion is older than current', () => {
    const mockSocket = createMockSocket();
    const video = createMockVideo(0.0);
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: video,
    });

    // Advance engine to Movie Version 2
    engine.setMovieVersion(2);
    expect(engine.getCurrentMovieVersion()).toBe(2);

    // Incoming state from stale Movie Version 1 (e.g. delayed packet from Movie A)
    engine.handleAuthoritativeState({
      stateVersion: 99,
      isPlaying: true,
      position: 120.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
      movieVersion: 1,
    });

    // Stale state from version 1 MUST be ignored; video should not seek to 120s
    expect(video.currentTime).toBe(0.0);

    // Incoming state for current Movie Version 2 MUST be applied
    engine.handleAuthoritativeState({
      stateVersion: 1,
      isPlaying: true,
      position: 15.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
      movieVersion: 2,
    });

    expect(video.currentTime).toBeGreaterThanOrEqual(14.9);

    engine.cleanup();
  });

  it('cleans up timers and socket listeners on cleanup()', () => {
    const mockSocket = createMockSocket();
    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      videoElement: null,
    });

    engine.cleanup();
    expect(mockSocket.off).toHaveBeenCalledWith('sync_pong');
    expect(mockSocket.off).toHaveBeenCalledWith('playback:state');
    expect(mockSocket.off).toHaveBeenCalledWith('playback:rejected');
  });

  it('synchronizes correctly with YouTubePlaybackTarget', () => {
    const mockSocket = createMockSocket();
    let ytState = 2; // Paused
    let ytTime = 10;
    let ytRate = 1.0;

    const mockYtPlayer = {
      playVideo: vi.fn(() => { ytState = 1; }),
      pauseVideo: vi.fn(() => { ytState = 2; }),
      seekTo: vi.fn((t: number, _allowSeekAhead?: boolean) => { ytTime = t; }),
      getCurrentTime: vi.fn(() => ytTime),
      getDuration: vi.fn(() => 300),
      getPlayerState: vi.fn(() => ytState),
      getPlaybackRate: vi.fn(() => ytRate),
      setPlaybackRate: vi.fn((r: number) => { ytRate = r; }),
    };

    const ytTarget = new YouTubePlaybackTarget(mockYtPlayer);

    const engine = new PlaybackSyncEngine({
      socket: mockSocket as any,
      roomCode: 'TEST01',
      isHost: false,
      target: ytTarget,
    });

    // Authoritative play command arrives
    engine.handleAuthoritativeState({
      stateVersion: 1,
      isPlaying: true,
      position: 50.0,
      playbackRate: 1.0,
      serverTime: Date.now(),
    });

    expect(mockYtPlayer.seekTo.mock.calls[0][0]).toBeCloseTo(50.0, 1);
    expect(mockYtPlayer.seekTo.mock.calls[0][1]).toBe(true);
    expect(mockYtPlayer.playVideo).toHaveBeenCalled();

    engine.cleanup();
    ytTarget.cleanup();
  });
});
