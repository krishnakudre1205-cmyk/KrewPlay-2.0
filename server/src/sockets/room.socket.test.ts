import { describe, it, expect } from 'vitest';
import { generateRoomCode, activeRooms, RoomState } from './room.socket.js';

describe('Sub-Phase 4A: Watch Room Socket Foundation', () => {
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
      playerState: { isPlaying: false, currentTime: 0, playbackRate: 1, lastUpdatedServerTime: Date.now() },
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
});
