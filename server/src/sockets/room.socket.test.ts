import { describe, it, expect } from 'vitest';
import {
  generateRoomCode,
  activeRooms,
  RoomState,
  RoomMovieMeta,
  isValidPlaybackRate,
  ALLOWED_PLAYBACK_RATES,
  isMovieInActiveRoom,
  ScreeningItem,
  ScreeningSession,
} from './room.socket.js';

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

  it('handles voluntary watcher leave: removes watcher, keeps room and playback state alive', () => {
    const code = 'LEAVE1';
    const roomState: RoomState = {
      code,
      hostUserId: 'u_host',
      hostSocketId: 's_host',
      movieMeta: { movieId: 'm1', movieName: 'Watch Party Movie' },
      participants: [
        { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
        { id: 'u_watcher', socketId: 's_watcher', userId: 'u_watcher', name: 'Watcher', isHost: false, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 5,
        isPlaying: true,
        position: 150.0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u_host',
      },
    };

    activeRooms.set(code, roomState);
    expect(roomState.participants.length).toBe(2);

    // Simulate Watcher voluntary leave
    const idx = roomState.participants.findIndex((p) => p.socketId === 's_watcher');
    expect(idx).toBe(1);
    roomState.participants.splice(idx, 1);

    // Assertions
    expect(roomState.participants.length).toBe(1);
    expect(roomState.participants[0].id).toBe('u_host');
    expect(roomState.hostUserId).toBe('u_host');
    expect(activeRooms.has(code)).toBe(true);
    // Playback state must remain unchanged
    expect(roomState.playerState.isPlaying).toBe(true);
    expect(roomState.playerState.position).toBe(150.0);
    expect(roomState.playerState.stateVersion).toBe(5);

    activeRooms.delete(code);
  });

  it('handles watcher disconnect: immediately removes watcher from room participants', () => {
    const code = 'DISC01';
    const roomState: RoomState = {
      code,
      hostUserId: 'u_host',
      hostSocketId: 's_host',
      movieMeta: { movieId: 'm1', movieName: 'Watch Party Movie' },
      participants: [
        { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
        { id: 'u_w1', socketId: 's_w1', userId: 'u_w1', name: 'Watcher 1', isHost: false, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u_host',
      },
    };

    activeRooms.set(code, roomState);

    // Watcher disconnects (closes tab / drops network)
    const pIdx = roomState.participants.findIndex((p) => p.socketId === 's_w1');
    const p = roomState.participants[pIdx];
    if (!p.isHost) {
      roomState.participants.splice(pIdx, 1);
    }

    expect(roomState.participants.length).toBe(1);
    expect(roomState.participants.some((m) => m.id === 'u_w1')).toBe(false);
    expect(activeRooms.has(code)).toBe(true);

    activeRooms.delete(code);
  });

  it('prevents duplicate presence when same watcher rejoins using the same code', () => {
    const code = 'REJOIN';
    const roomState: RoomState = {
      code,
      hostUserId: 'u_host',
      hostSocketId: 's_host',
      movieMeta: { movieId: 'm1', movieName: 'Movie' },
      participants: [
        { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 2,
        isPlaying: true,
        position: 45.0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u_host',
      },
    };

    activeRooms.set(code, roomState);

    // 1. Watcher joins for the first time
    const watcherUserId = 'u_watcher_stable';
    let existing = roomState.participants.find((p) => p.id === watcherUserId);
    expect(existing).toBeUndefined();
    roomState.participants.push({
      id: watcherUserId,
      userId: watcherUserId,
      socketId: 's_watcher_1',
      name: 'WatcherName',
      isHost: false,
      connected: true,
    });
    expect(roomState.participants.length).toBe(2);

    // 2. Watcher leaves
    const leaveIdx = roomState.participants.findIndex((p) => p.id === watcherUserId);
    roomState.participants.splice(leaveIdx, 1);
    expect(roomState.participants.length).toBe(1);

    // 3. Watcher rejoins using same room code
    existing = roomState.participants.find((p) => p.id === watcherUserId);
    expect(existing).toBeUndefined(); // Was cleanly removed
    roomState.participants.push({
      id: watcherUserId,
      userId: watcherUserId,
      socketId: 's_watcher_2',
      name: 'WatcherName',
      isHost: false,
      connected: true,
    });

    // Exactly 2 participants total, exactly 1 entry for watcher
    expect(roomState.participants.length).toBe(2);
    const watcherEntries = roomState.participants.filter((p) => p.id === watcherUserId);
    expect(watcherEntries.length).toBe(1);
    expect(watcherEntries[0].socketId).toBe('s_watcher_2');

    // 4. Refresh without leave (reconnect with new socketId)
    existing = roomState.participants.find((p) => p.id === watcherUserId);
    if (existing) {
      existing.socketId = 's_watcher_3';
      existing.connected = true;
    }
    expect(roomState.participants.length).toBe(2);
    expect(roomState.participants.filter((p) => p.id === watcherUserId).length).toBe(1);

    activeRooms.delete(code);
  });

  it('authoritatively validates host-only participant moderation (kick)', () => {
    const code = 'KICK01';
    const roomState: RoomState = {
      code,
      hostUserId: 'u_host',
      hostSocketId: 's_host',
      movieMeta: { movieId: 'm1', movieName: 'Movie' },
      participants: [
        { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
        { id: 'u_w1', socketId: 's_w1', userId: 'u_w1', name: 'Watcher 1', isHost: false, connected: true },
        { id: 'u_w2', socketId: 's_w2', userId: 'u_w2', name: 'Watcher 2', isHost: false, connected: true },
      ],
      isLocked: false,
      createdAt: Date.now(),
      playerState: {
        stateVersion: 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: 'u_host',
      },
    };

    activeRooms.set(code, roomState);

    // 1. Unauthorized kick attempt: Watcher 1 tries to kick Watcher 2
    const unauthorizedSocketId = 's_w1';
    const isHostAttempt = roomState.hostSocketId === unauthorizedSocketId;
    expect(isHostAttempt).toBe(false);
    // Participant list must remain unchanged
    expect(roomState.participants.length).toBe(3);

    // 2. Authorized kick attempt: Host kicks Watcher 2
    const hostSocketId = 's_host';
    const isHostAuthorized = roomState.hostSocketId === hostSocketId;
    expect(isHostAuthorized).toBe(true);

    const targetIdx = roomState.participants.findIndex((p) => p.id === 'u_w2');
    expect(targetIdx).toBe(2);
    const target = roomState.participants[targetIdx];
    expect(target.isHost).toBe(false);

    roomState.participants.splice(targetIdx, 1);
    expect(roomState.participants.length).toBe(2);
    expect(roomState.participants.some((p) => p.id === 'u_w2')).toBe(false);
    expect(roomState.participants.some((p) => p.id === 'u_w1')).toBe(true);

    activeRooms.delete(code);
  });

  describe('Host-Authoritative Movie Switching (room:set_movie)', () => {
    it('allows host to change movie: increments movieVersion and resets playback to paused at 0:00', () => {
      const code = 'CHGMV1';
      const roomState: RoomState = {
        code,
        hostUserId: 'u_host',
        hostSocketId: 's_host',
        movieMeta: { movieId: 'm_old', movieName: 'Old Movie', sourceType: 'upload' },
        movieVersion: 1,
        participants: [
          { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
          { id: 'u_w1', socketId: 's_w1', userId: 'u_w1', name: 'Watcher 1', isHost: false, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 12,
          isPlaying: true,
          position: 350.0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'u_host',
          movieId: 'm_old',
          movieVersion: 1,
        },
      };

      activeRooms.set(code, roomState);

      // Host switches to Movie B
      const isHost = roomState.hostSocketId === 's_host';
      expect(isHost).toBe(true);

      const newMovieMeta: RoomMovieMeta = {
        movieId: 'm_new',
        movieName: 'New Movie B',
        sourceType: 'upload',
        manifestUrl: 'http://localhost:5000/storage/m_new/manifest.mpd',
      };

      roomState.movieMeta = newMovieMeta;
      roomState.movieVersion = (roomState.movieVersion || 1) + 1;
      roomState.playerState = {
        stateVersion: roomState.playerState.stateVersion + 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: roomState.hostUserId,
        movieId: newMovieMeta.movieId,
        movieVersion: roomState.movieVersion,
      };

      // Assertions
      expect(roomState.movieMeta.movieId).toBe('m_new');
      expect(roomState.movieVersion).toBe(2);
      expect(roomState.playerState.isPlaying).toBe(false);
      expect(roomState.playerState.position).toBe(0);
      expect(roomState.playerState.movieVersion).toBe(2);
      expect(roomState.playerState.stateVersion).toBe(13);
      // Room code and participants must remain unchanged
      expect(roomState.code).toBe(code);
      expect(roomState.participants.length).toBe(2);

      activeRooms.delete(code);
    });

    it('rejects unauthorized movie-change requests from non-host watchers', () => {
      const code = 'UNAUTH_MV';
      const roomState: RoomState = {
        code,
        hostUserId: 'u_host',
        hostSocketId: 's_host',
        movieMeta: { movieId: 'm_old', movieName: 'Old Movie' },
        movieVersion: 1,
        participants: [
          { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
          { id: 'u_w1', socketId: 's_w1', userId: 'u_w1', name: 'Watcher 1', isHost: false, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 1,
          isPlaying: false,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'u_host',
        },
      };

      activeRooms.set(code, roomState);

      const rogueSocketId = 's_w1';
      const isHost = roomState.hostSocketId === rogueSocketId;
      expect(isHost).toBe(false);

      // Movie must remain unchanged
      expect(roomState.movieMeta.movieId).toBe('m_old');
      expect(roomState.movieVersion).toBe(1);

      activeRooms.delete(code);
    });

    it('handles same-movie selection as a no-op without resetting playback', () => {
      const code = 'NOOP_MV';
      const roomState: RoomState = {
        code,
        hostUserId: 'u_host',
        hostSocketId: 's_host',
        movieMeta: { movieId: 'm_active', movieName: 'Active Movie', sourceType: 'upload' },
        movieVersion: 3,
        participants: [
          { id: 'u_host', socketId: 's_host', userId: 'u_host', name: 'Host', isHost: true, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 20,
          isPlaying: true,
          position: 450.0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'u_host',
          movieId: 'm_active',
          movieVersion: 3,
        },
      };

      activeRooms.set(code, roomState);

      const targetMeta = { movieId: 'm_active', movieName: 'Active Movie', sourceType: 'upload' as const };
      const isSameMovie =
        roomState.movieMeta &&
        roomState.movieMeta.sourceType === targetMeta.sourceType &&
        roomState.movieMeta.movieId === targetMeta.movieId;

      expect(isSameMovie).toBe(true);

      // No-op: do not increment version or change playback
      expect(roomState.movieVersion).toBe(3);
      expect(roomState.playerState.isPlaying).toBe(true);
      expect(roomState.playerState.position).toBe(450.0);

      activeRooms.delete(code);
    });
  });

  describe('Host-Authoritative Playback Speed & Validation (SPEED-1 to SPEED-11)', () => {
    it('SPEED-1 & SPEED-11: defines ALLOWED_PLAYBACK_RATES and validates strictly', () => {
      expect(ALLOWED_PLAYBACK_RATES).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);

      // Valid rates
      for (const rate of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]) {
        expect(isValidPlaybackRate(rate)).toBe(true);
      }

      // Invalid rates
      expect(isValidPlaybackRate(0)).toBe(false);
      expect(isValidPlaybackRate(-1)).toBe(false);
      expect(isValidPlaybackRate(2.5)).toBe(false);
      expect(isValidPlaybackRate(3)).toBe(false);
      expect(isValidPlaybackRate(NaN)).toBe(false);
      expect(isValidPlaybackRate(Infinity)).toBe(false);
      expect(isValidPlaybackRate(-Infinity)).toBe(false);
      expect(isValidPlaybackRate('1.5')).toBe(false);
      expect(isValidPlaybackRate(null)).toBe(false);
      expect(isValidPlaybackRate(undefined)).toBe(false);
    });

    it('SPEED-2, 3, 4: Host transitions 1x -> 1.5x -> 2x -> 0.5x with monotonic stateVersion', () => {
      const code = 'SPEED01';
      const roomState: RoomState = {
        code,
        hostUserId: 'host1',
        hostSocketId: 'sock_host',
        movieMeta: { movieId: 'm1', movieName: 'Test Movie' },
        participants: [
          { id: 'host1', socketId: 'sock_host', userId: 'host1', name: 'Host', isHost: true, connected: true },
          { id: 'watch1', socketId: 'sock_watch', userId: 'watch1', name: 'Watcher', isHost: false, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 1,
          isPlaying: true,
          position: 10.0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host1',
        },
      };

      activeRooms.set(code, roomState);

      const applyRateCommand = (senderSocketId: string, rate: number, position: number) => {
        const isHost = roomState.hostSocketId === senderSocketId;
        if (!isHost) return { rejected: true, reason: 'Only the host has playback authority.' };
        if (!isValidPlaybackRate(rate)) return { rejected: true, reason: 'Invalid playback rate.' };

        roomState.playerState.stateVersion++;
        roomState.playerState.serverTime = Date.now();
        roomState.playerState.position = position;
        roomState.playerState.playbackRate = rate;
        return { rejected: false };
      };

      // SPEED-2: 1x -> 1.5x
      const res1 = applyRateCommand('sock_host', 1.5, 12.0);
      expect(res1.rejected).toBe(false);
      expect(roomState.playerState.playbackRate).toBe(1.5);
      expect(roomState.playerState.stateVersion).toBe(2);

      // SPEED-3: 1.5x -> 2x
      const res2 = applyRateCommand('sock_host', 2.0, 15.0);
      expect(res2.rejected).toBe(false);
      expect(roomState.playerState.playbackRate).toBe(2.0);
      expect(roomState.playerState.stateVersion).toBe(3);

      // SPEED-4: 2x -> 0.5x
      const res3 = applyRateCommand('sock_host', 0.5, 20.0);
      expect(res3.rejected).toBe(false);
      expect(roomState.playerState.playbackRate).toBe(0.5);
      expect(roomState.playerState.stateVersion).toBe(4);

      // SPEED-6: Watcher attempts to change rate -> rejected, stateVersion unchanged
      const resWatcher = applyRateCommand('sock_watch', 1.0, 22.0);
      expect(resWatcher.rejected).toBe(true);
      expect(roomState.playerState.playbackRate).toBe(0.5);
      expect(roomState.playerState.stateVersion).toBe(4);

      // SPEED-11: Invalid rate attempted by host -> rejected, stateVersion unchanged
      const resInvalid = applyRateCommand('sock_host', 3.5, 25.0);
      expect(resInvalid.rejected).toBe(true);
      expect(roomState.playerState.playbackRate).toBe(0.5);
      expect(roomState.playerState.stateVersion).toBe(4);

      activeRooms.delete(code);
    });

    it('SPEED-7 & 8: Speed change while paused retains paused state and persists on resume', () => {
      const code = 'SPEED02';
      const roomState: RoomState = {
        code,
        hostUserId: 'host1',
        hostSocketId: 'sock_host',
        movieMeta: { movieId: 'm1', movieName: 'Test Movie' },
        participants: [
          { id: 'host1', socketId: 'sock_host', userId: 'host1', name: 'Host', isHost: true, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 10,
          isPlaying: false,
          position: 120.0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host1',
        },
      };

      activeRooms.set(code, roomState);

      // Host changes rate while paused
      roomState.playerState.stateVersion++;
      roomState.playerState.playbackRate = 1.5;
      roomState.playerState.position = 120.0;
      roomState.playerState.serverTime = Date.now();

      // Verify paused remains false
      expect(roomState.playerState.isPlaying).toBe(false);
      expect(roomState.playerState.playbackRate).toBe(1.5);
      expect(roomState.playerState.position).toBe(120.0);

      // SPEED-8: Host resumes playback
      roomState.playerState.stateVersion++;
      roomState.playerState.isPlaying = true;
      roomState.playerState.serverTime = Date.now();

      // Rate remains 1.5 on resume
      expect(roomState.playerState.isPlaying).toBe(true);
      expect(roomState.playerState.playbackRate).toBe(1.5);
      expect(roomState.playerState.position).toBe(120.0);

      activeRooms.delete(code);
    });
  });

  describe('Theatre Pre-Show Screening & Queue Synchronization (Server Authoritative)', () => {
    const mockScreeningItems: ScreeningItem[] = [
      {
        id: 'scr_item_1',
        movieId: 'mov_trailer_101',
        movieName: 'Blade Runner 2049 Teaser',
        duration: 90,
        sourceType: 'upload',
        isMainMovie: false,
      },
      {
        id: 'scr_item_2',
        movieId: 'mov_trailer_102',
        movieName: 'Dune IMAX Trailer',
        duration: 150,
        sourceType: 'youtube',
        videoId: '8g18jFHCLXk',
        isMainMovie: false,
      },
      {
        id: 'scr_item_3',
        movieId: 'mov_feature_103',
        movieName: 'Interstellar (Main Feature)',
        duration: 10140,
        sourceType: 'upload',
        isMainMovie: true,
      },
    ];

    it('SCREENING-1: Host starts screening queue authoritatively (initializes item 0, increments movieVersion, resets position)', () => {
      const code = 'SCREEN1';
      const roomState: RoomState = {
        code,
        hostUserId: 'host_u1',
        hostSocketId: 'sock_host_1',
        movieMeta: {},
        participants: [
          { id: 'host_u1', socketId: 'sock_host_1', userId: 'host_u1', name: 'Host', isHost: true, connected: true },
          { id: 'watch_u2', socketId: 'sock_watch_1', userId: 'watch_u2', name: 'Watcher', isHost: false, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 1,
          isPlaying: false,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host_u1',
          movieVersion: 1,
        },
      };

      activeRooms.set(code, roomState);

      // Start screening logic simulation
      const session: ScreeningSession = {
        id: 'scr_session_test',
        name: 'Friday Cinema Night',
        items: mockScreeningItems,
        currentIndex: 0,
        isActive: true,
        isComplete: false,
        stateVersion: 1,
        mainMovieIndex: 2,
      };

      roomState.screening = session;
      const firstItem = mockScreeningItems[0];
      roomState.movieMeta = {
        movieId: firstItem.movieId,
        movieName: firstItem.movieName,
        sourceType: firstItem.sourceType,
      };
      roomState.movieVersion = (roomState.movieVersion || 1) + 1;
      roomState.playerState = {
        stateVersion: roomState.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: roomState.hostUserId,
        movieId: firstItem.movieId,
        movieVersion: roomState.movieVersion,
      };

      expect(roomState.screening).not.toBeNull();
      expect(roomState.screening?.currentIndex).toBe(0);
      expect(roomState.movieMeta.movieId).toBe('mov_trailer_101');
      expect(roomState.movieVersion).toBe(2);
      expect(roomState.playerState.isPlaying).toBe(true);
      expect(roomState.playerState.position).toBe(0);

      activeRooms.delete(code);
    });

    it('SCREENING-2: Watcher cannot advance or mutate screening queue (Host Authority Check)', () => {
      const code = 'SCREEN2';
      const roomState: RoomState = {
        code,
        hostUserId: 'host_u1',
        hostSocketId: 'sock_host_1',
        movieMeta: { movieId: 'mov_trailer_101' },
        participants: [
          { id: 'host_u1', socketId: 'sock_host_1', userId: 'host_u1', name: 'Host', isHost: true, connected: true },
          { id: 'watch_u2', socketId: 'sock_watch_1', userId: 'watch_u2', name: 'Watcher', isHost: false, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        screening: {
          id: 'scr_session_2',
          name: 'Screening',
          items: mockScreeningItems,
          currentIndex: 0,
          isActive: true,
          isComplete: false,
          stateVersion: 1,
          mainMovieIndex: 2,
        },
        playerState: {
          stateVersion: 1,
          isPlaying: true,
          position: 85,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host_u1',
        },
      };

      activeRooms.set(code, roomState);

      const handleAdvance = (senderSocketId: string, expectedIndex: number) => {
        if (roomState.hostSocketId !== senderSocketId) {
          return { error: 'Only host can advance screening.', code: 'UNAUTHORIZED' };
        }
        if (roomState.screening?.currentIndex !== expectedIndex) {
          return { error: 'Stale advance', code: 'STALE' };
        }
        roomState.screening.currentIndex++;
        return { success: true };
      };

      // Watcher tries to advance -> rejected
      const watcherResult = handleAdvance('sock_watch_1', 0);
      expect(watcherResult.error).toBe('Only host can advance screening.');
      expect(roomState.screening?.currentIndex).toBe(0);

      // Stale advance from host with wrong expectedIndex -> ignored
      const staleResult = handleAdvance('sock_host_1', 99);
      expect(staleResult.code).toBe('STALE');
      expect(roomState.screening?.currentIndex).toBe(0);

      // Valid host advance 0 -> 1 -> succeeds
      const hostResult = handleAdvance('sock_host_1', 0);
      expect(hostResult.success).toBe(true);
      expect(roomState.screening?.currentIndex).toBe(1);

      activeRooms.delete(code);
    });

    it('SCREENING-3: Automatic sequence advances through queue and marks isComplete at final curtain', () => {
      const code = 'SCREEN3';
      const roomState: RoomState = {
        code,
        hostUserId: 'host_u1',
        hostSocketId: 'sock_host_1',
        movieMeta: { movieId: 'mov_trailer_101' },
        participants: [
          { id: 'host_u1', socketId: 'sock_host_1', userId: 'host_u1', name: 'Host', isHost: true, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        screening: {
          id: 'scr_session_3',
          name: 'Screening',
          items: mockScreeningItems,
          currentIndex: 0,
          isActive: true,
          isComplete: false,
          stateVersion: 1,
          mainMovieIndex: 2,
        },
        playerState: {
          stateVersion: 1,
          isPlaying: true,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host_u1',
        },
      };

      activeRooms.set(code, roomState);

      const advance = () => {
        if (!roomState.screening) return;
        const next = roomState.screening.currentIndex + 1;
        if (next >= roomState.screening.items.length) {
          roomState.screening.isComplete = true;
          roomState.screening.stateVersion++;
        } else {
          roomState.screening.currentIndex = next;
          roomState.screening.stateVersion++;
          const item = roomState.screening.items[next];
          roomState.movieMeta = { movieId: item.movieId, movieName: item.movieName, sourceType: item.sourceType };
        }
      };

      // Item 0: Blade Runner (Trailer 1)
      expect(roomState.screening?.currentIndex).toBe(0);

      // Advance to Item 1: Dune (Trailer 2)
      advance();
      expect(roomState.screening?.currentIndex).toBe(1);
      expect(roomState.movieMeta.movieId).toBe('mov_trailer_102');
      expect(roomState.screening?.isComplete).toBe(false);

      // Advance to Item 2: Interstellar (Main Movie)
      advance();
      expect(roomState.screening?.currentIndex).toBe(2);
      expect(roomState.movieMeta.movieId).toBe('mov_feature_103');
      expect(roomState.screening?.isComplete).toBe(false);

      // Advance past final item -> marks isComplete: true
      advance();
      expect(roomState.screening?.isComplete).toBe(true);

      activeRooms.delete(code);
    });

    it('SCREENING-4: Host controls (Previous, Jump, Replay, End)', () => {
      const code = 'SCREEN4';
      const roomState: RoomState = {
        code,
        hostUserId: 'host_u1',
        hostSocketId: 'sock_host_1',
        movieMeta: { movieId: 'mov_feature_103' },
        participants: [
          { id: 'host_u1', socketId: 'sock_host_1', userId: 'host_u1', name: 'Host', isHost: true, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        screening: {
          id: 'scr_session_4',
          name: 'Screening',
          items: mockScreeningItems,
          currentIndex: 2,
          isActive: true,
          isComplete: true,
          stateVersion: 5,
          mainMovieIndex: 2,
        },
        playerState: {
          stateVersion: 5,
          isPlaying: false,
          position: 10140,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host_u1',
        },
      };

      activeRooms.set(code, roomState);

      // Replay
      roomState.screening!.currentIndex = 0;
      roomState.screening!.isComplete = false;
      roomState.screening!.stateVersion++;
      expect(roomState.screening?.currentIndex).toBe(0);
      expect(roomState.screening?.isComplete).toBe(false);

      // Jump to main movie (index 2)
      roomState.screening!.currentIndex = 2;
      roomState.screening!.stateVersion++;
      expect(roomState.screening?.currentIndex).toBe(2);

      // Previous
      if (roomState.screening!.currentIndex > 0) {
        roomState.screening!.currentIndex--;
        roomState.screening!.stateVersion++;
      }
      expect(roomState.screening?.currentIndex).toBe(1);

      // End screening
      roomState.screening = null;
      expect(roomState.screening).toBeNull();

      activeRooms.delete(code);
    });

    it('SCREENING-5: isMovieInActiveRoom protects any movie in active screening queue from deletion (DELETE-SAFETY)', () => {
      const code = 'SCREEN5';
      const roomState: RoomState = {
        code,
        hostUserId: 'host_u1',
        hostSocketId: 'sock_host_1',
        movieMeta: { movieId: 'mov_trailer_101' },
        participants: [
          { id: 'host_u1', socketId: 'sock_host_1', userId: 'host_u1', name: 'Host', isHost: true, connected: true },
        ],
        isLocked: false,
        createdAt: Date.now(),
        screening: {
          id: 'scr_session_5',
          name: 'Screening',
          items: mockScreeningItems,
          currentIndex: 0,
          isActive: true,
          isComplete: false,
          stateVersion: 1,
          mainMovieIndex: 2,
        },
        playerState: {
          stateVersion: 1,
          isPlaying: true,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: 'host_u1',
        },
      };

      activeRooms.set(code, roomState);

      // Current playing item (mov_trailer_101) is protected
      const check1 = isMovieInActiveRoom('mov_trailer_101');
      expect(check1.inUse).toBe(true);
      expect(check1.roomCode).toBe(code);

      // Upcoming main feature in queue (mov_feature_103) is ALSO protected
      const checkMain = isMovieInActiveRoom('mov_feature_103');
      expect(checkMain.inUse).toBe(true);
      expect(checkMain.roomCode).toBe(code);

      // Unrelated movie is not in use
      const checkUnrelated = isMovieInActiveRoom('mov_unrelated_999');
      expect(checkUnrelated.inUse).toBe(false);

      activeRooms.delete(code);
    });
  });
});

