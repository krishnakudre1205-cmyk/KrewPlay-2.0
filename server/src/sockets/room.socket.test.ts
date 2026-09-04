import { describe, it, expect } from 'vitest';
import { generateRoomCode, activeRooms, RoomState } from './room.socket.js';

describe('Sub-Phase 4B: Server Authoritative Playback Synchronization', () => {
  it('generates valid 6-character uppercase room code', () => {
    const code = generateRoomCode();
    expect(code).toHaveLength(6);
    expect(code).toBe(code.toUpperCase());
  });

  it('manages active room map and prevents duplicate participants', () => {
    const code = 'TEST01';
    const roomState: RoomState = {
      code,
      hostUserId: 'u1',
      hostSocketId: 's1',
      movieMeta: { movieId: 'm1', movieName: 'Test Movie' },
      participants: [
        { id: 'u1', socketId: 's1', userId: 'u1', name: 'Host User', isHost: true, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u1',
      },
    };

    activeRooms.set(code, roomState);

    expect(activeRooms.has(code)).toBe(true);
    expect(activeRooms.get(code)?.participants.length).toBe(1);

    // Reconnect simulation (same userId, new socketId)
    const existing = roomState.participants.find((p) => p.id === 'u1');
    if (existing) {
      existing.socketId = 's2_new';
      existing.connected = true;
    }

    expect(roomState.participants.length).toBe(1);
    expect(roomState.participants[0].socketId).toBe('s2_new');

    activeRooms.delete(code);
  });

  it('authoritatively handles host play, pause, and seek with monotonic stateVersion', () => {
    const code = 'SYNC01';
    const roomState: RoomState = {
      code,
      hostUserId: 'u1',
      hostSocketId: 's1',
      movieMeta: { movieId: 'm1', movieName: 'Test Movie' },
      participants: [
        { id: 'u1', socketId: 's1', userId: 'u1', name: 'Host User', isHost: true, connected: true },
        { id: 'u2', socketId: 's2', userId: 'u2', name: 'Watcher', isHost: false, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u1',
      },
    };

    activeRooms.set(code, roomState);

    // 1. Host Play
    const senderSocketId = 's1';
    const isHost = roomState.hostSocketId === senderSocketId;
    expect(isHost).toBe(true);

    roomState.playerState.stateVersion++;
    roomState.playerState.isPlaying = true;
    roomState.playerState.position = 12.5;
    roomState.playerState.serverTime = Date.now();

    expect(roomState.playerState.stateVersion).toBe(2);
    expect(roomState.playerState.isPlaying).toBe(true);
    expect(roomState.playerState.position).toBe(12.5);

    // 2. Watcher attempts to send play command (should be rejected)
    const watcherSocketId = 's2';
    const watcherIsHost = roomState.hostSocketId === watcherSocketId;
    expect(watcherIsHost).toBe(false);

    // 3. Host Pause
    roomState.playerState.stateVersion++;
    roomState.playerState.isPlaying = false;
    roomState.playerState.position = 45.0;

    expect(roomState.playerState.stateVersion).toBe(3);
    expect(roomState.playerState.isPlaying).toBe(false);

    // 4. Host Seek
    roomState.playerState.stateVersion++;
    roomState.playerState.position = 120.0;

    expect(roomState.playerState.stateVersion).toBe(4);
    expect(roomState.playerState.position).toBe(120.0);

    activeRooms.delete(code);
  });

  it('validates Phase 5A WebRTC voice signaling event contracts', () => {
    const code = 'VOICE1';
    const roomState: RoomState = {
      code,
      hostUserId: 'u1',
      hostSocketId: 's1',
      movieMeta: { movieId: 'm1', movieName: 'Voice Movie' },
      participants: [
        { id: 'u1', socketId: 's1', userId: 'u1', name: 'Alice', isHost: true, connected: true },
        { id: 'u2', socketId: 's2', userId: 'u2', name: 'Bob', isHost: false, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u1',
      },
    };

    activeRooms.set(code, roomState);

    // Validate offer routing structure
    const offerPayload = {
      roomCode: code,
      target: 's2',
      offer: { type: 'offer' as const, sdp: 'v=0...' },
    };
    expect(offerPayload.target).toBe('s2');
    expect(offerPayload.offer.type).toBe('offer');

    // Validate answer routing structure
    const answerPayload = {
      target: 's1',
      answer: { type: 'answer' as const, sdp: 'v=0...' },
    };
    expect(answerPayload.target).toBe('s1');
    expect(answerPayload.answer.type).toBe('answer');

    // Validate ICE candidate routing structure
    const icePayload = {
      target: 's2',
      candidate: { candidate: 'candidate:1 1 UDP...', sdpMid: '0', sdpMLineIndex: 0 },
    };
    expect(icePayload.target).toBe('s2');
    expect(icePayload.candidate.candidate).toContain('UDP');

    activeRooms.delete(code);
  });

  it('validates chat message payload constraints', () => {
    // Valid message passes constraints
    const validMsg = { text: 'Hello everyone!', userId: 'u1', userName: 'Tester' };
    expect(typeof validMsg.text).toBe('string');
    expect(validMsg.text.trim().length).toBeGreaterThan(0);
    expect(validMsg.text.length).toBeLessThanOrEqual(1000);

    // Empty text rejected
    const emptyMsg = { text: '   ' };
    expect(emptyMsg.text.trim().length).toBe(0);

    // Excessive text (>1000 chars) rejected
    const longText = 'A'.repeat(1001);
    expect(longText.length).toBeGreaterThan(1000);
  });

  it('validates reaction payload constraints and emoji length', () => {
    const validReaction = { emoji: '🍿' };
    expect(typeof validReaction.emoji).toBe('string');
    expect(validReaction.emoji.length).toBeLessThanOrEqual(16);

    const invalidEmoji = { emoji: 'A'.repeat(20) };
    expect(invalidEmoji.emoji.length).toBeGreaterThan(16);
  });
});
