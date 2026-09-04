import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WebRtcVoiceEngine } from './WebRtcVoiceEngine';
import { VoiceState } from '../../types';

describe('Phase 5A: WebRtcVoiceEngine Unit Tests', () => {
  let mockSocket: any;
  let voiceEngine: WebRtcVoiceEngine;
  let stateHistory: { state: VoiceState; isMuted: boolean }[] = [];

  const mockTrack = {
    enabled: true,
    stop: vi.fn(),
  };

  const mockStream = {
    getTracks: () => [mockTrack],
    getAudioTracks: () => [mockTrack],
  };

  beforeEach(() => {
    stateHistory = [];

    // Mock Socket
    const listeners = new Map<string, Function>();
    mockSocket = {
      id: 'sock_client_1',
      emit: vi.fn(),
      on: vi.fn((event: string, cb: Function) => listeners.set(event, cb)),
      off: vi.fn((event: string) => listeners.delete(event)),
      _trigger: async (event: string, data: any) => {
        const fn = listeners.get(event);
        if (fn) return await fn(data);
      },
    };

    // Mock navigator.mediaDevices.getUserMedia
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
      },
      configurable: true,
    });

    // Mock RTCPeerConnection
    (global as any).RTCPeerConnection = class MockPeerConnection {
      connectionState = 'new';
      iceConnectionState = 'new';
      onicecandidate: any = null;
      onconnectionstatechange: any = null;
      ontrack: any = null;

      addTrack = vi.fn();
      createOffer = vi.fn().mockResolvedValue({ type: 'offer', sdp: 'mock_sdp_offer' });
      createAnswer = vi.fn().mockResolvedValue({ type: 'answer', sdp: 'mock_sdp_answer' });
      setLocalDescription = vi.fn().mockResolvedValue(undefined);
      setRemoteDescription = vi.fn().mockResolvedValue(undefined);
      addIceCandidate = vi.fn().mockResolvedValue(undefined);
      close = vi.fn();
    };

    (global as any).RTCSessionDescription = class MockSessionDescription {
      type: string;
      sdp: string;
      constructor(init: any) {
        this.type = init.type;
        this.sdp = init.sdp;
      }
    };

    (global as any).RTCIceCandidate = class MockIceCandidate {
      candidate: string;
      constructor(init: any) {
        this.candidate = init.candidate;
      }
    };

    // Mock HTMLAudioElement / Audio
    (global as any).Audio = class MockAudio {
      autoplay = false;
      srcObject = null;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
    };

    voiceEngine = new WebRtcVoiceEngine(mockSocket, (state, isMuted) => {
      stateHistory.push({ state, isMuted });
    });
  });

  afterEach(() => {
    voiceEngine.leaveVoice();
    vi.clearAllMocks();
  });

  it('starts in "off" state', () => {
    expect(voiceEngine.getState()).toBe('off');
    expect(voiceEngine.getIsMuted()).toBe(false);
    expect(voiceEngine.getConnectedPeersCount()).toBe(0);
  });

  it('handles successful joinVoice and transitions state correctly', async () => {
    const success = await voiceEngine.joinVoice('ROOM12');
    expect(success).toBe(true);

    // Sequence: requesting_permission -> connecting -> connected
    expect(stateHistory.map((s) => s.state)).toContain('requesting_permission');
    expect(stateHistory.map((s) => s.state)).toContain('connecting');
    expect(voiceEngine.getState()).toBe('connected');

    expect(mockSocket.emit).toHaveBeenCalledWith('voice:join', { roomCode: 'ROOM12' });
  });

  it('handles permission denied error from getUserMedia', async () => {
    const notAllowedError = new Error('Permission denied');
    notAllowedError.name = 'NotAllowedError';
    (navigator.mediaDevices.getUserMedia as any).mockRejectedValueOnce(notAllowedError);

    const success = await voiceEngine.joinVoice('ROOM12');
    expect(success).toBe(false);
    expect(voiceEngine.getState()).toBe('permission_denied');
  });

  it('toggles microphone mute state and enables/disables tracks', async () => {
    await voiceEngine.joinVoice('ROOM12');

    expect(voiceEngine.getIsMuted()).toBe(false);
    expect(mockTrack.enabled).toBe(true);

    const muted = voiceEngine.toggleMute();
    expect(muted).toBe(true);
    expect(voiceEngine.getIsMuted()).toBe(true);
    expect(mockTrack.enabled).toBe(false);

    const unmuted = voiceEngine.toggleMute();
    expect(unmuted).toBe(false);
    expect(voiceEngine.getIsMuted()).toBe(false);
    expect(mockTrack.enabled).toBe(true);
  });

  it('creates peer connection and sends offer when peer joins', async () => {
    await voiceEngine.joinVoice('ROOM12');

    // Simulate another peer joining voice
    await mockSocket._trigger('voice:user_joined', { socketId: 'sock_peer_2' });

    expect(voiceEngine.getConnectedPeersCount()).toBe(1);
    expect(mockSocket.emit).toHaveBeenCalledWith(
      'voice:offer',
      expect.objectContaining({
        roomCode: 'ROOM12',
        target: 'sock_peer_2',
        offer: { type: 'offer', sdp: 'mock_sdp_offer' },
      })
    );
  });

  it('handles incoming offer, creates answer, and sends it to target', async () => {
    await voiceEngine.joinVoice('ROOM12');

    await mockSocket._trigger('voice:offer', {
      from: 'sock_peer_3',
      offer: { type: 'offer', sdp: 'remote_sdp_offer' },
    });

    expect(voiceEngine.getConnectedPeersCount()).toBe(1);
    expect(mockSocket.emit).toHaveBeenCalledWith('voice:answer', {
      target: 'sock_peer_3',
      answer: { type: 'answer', sdp: 'mock_sdp_answer' },
    });
  });

  it('cleans up peer connection when peer leaves voice channel', async () => {
    await voiceEngine.joinVoice('ROOM12');
    await mockSocket._trigger('voice:user_joined', { socketId: 'sock_peer_4' });
    expect(voiceEngine.getConnectedPeersCount()).toBe(1);

    await mockSocket._trigger('voice:user_left', { socketId: 'sock_peer_4' });
    expect(voiceEngine.getConnectedPeersCount()).toBe(0);
  });

  it('completely cleans up hardware tracks and peer connections on leaveVoice', async () => {
    await voiceEngine.joinVoice('ROOM12');
    await mockSocket._trigger('voice:user_joined', { socketId: 'sock_peer_5' });

    voiceEngine.leaveVoice();

    expect(voiceEngine.getState()).toBe('off');
    expect(voiceEngine.getConnectedPeersCount()).toBe(0);
    expect(mockTrack.stop).toHaveBeenCalled();
    expect(mockSocket.emit).toHaveBeenCalledWith('voice:leave', { roomCode: 'ROOM12' });
  });
});
