import { describe, it, expect, vi } from 'vitest';
import { PlaybackSyncEngine } from './PlaybackSyncEngine';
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
});
