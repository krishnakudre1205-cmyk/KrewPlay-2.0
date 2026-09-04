import crypto from 'crypto';
import { Server, Socket } from 'socket.io';
import { cryptoUtils } from '../utils/crypto.utils.js';

export interface RoomParticipant {
  id: string;
  socketId: string;
  userId?: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  avatar?: any;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  src: string;
  kind?: 'subtitles' | 'captions';
  default?: boolean;
}

export interface AudioTrackData {
  id: string;
  label: string;
  language: string;
  kind?: string;
  default?: boolean;
  role?: string;
  accessibility?: string;
  codec?: string;
}

export interface RoomMovieMeta {
  movieId?: string;
  movieName?: string;
  sourceType?: 'upload' | 'url' | 'local';
  manifestUrl?: string;
  videoUrl?: string;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrackData[];
}

export interface AuthoritativePlayerState {
  stateVersion: number;
  isPlaying: boolean;
  position: number;
  playbackRate: number;
  serverTime: number;
  hostUserId?: string;
}

export interface RoomState {
  code: string;
  hostUserId: string;
  hostSocketId: string;
  movieMeta: RoomMovieMeta;
  participants: RoomParticipant[];
  isLocked: boolean;
  createdAt: number;
  playerState: AuthoritativePlayerState;
}

export const activeRooms = new Map<string, RoomState>();
const reactionRateLimits = new Map<string, { count: number; resetTime: number }>();

const ROOM_CODE_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS[bytes[i] % ROOM_CODE_CHARS.length];
  }
  return code;
}

export function setupRoomSocket(io: Server) {
  io.on('connection', (socket: Socket) => {
    // NTP Clock Sync Ping/Pong
    socket.on('sync_ping', (data: { clientTime: number }) => {
      socket.emit('sync_pong', {
        clientTime: data.clientTime,
        serverTime: Date.now(),
      });
    });

    // Room Create Handler
    socket.on('room:create', (payload: {
      userId?: string;
      username?: string;
      movieMeta?: RoomMovieMeta;
    }) => {
      const code = generateRoomCode();
      const userId = payload.userId || `user_${cryptoUtils.generateId(6)}`;
      const username = payload.username || 'Host';

      const hostParticipant: RoomParticipant = {
        id: userId,
        socketId: socket.id,
        userId,
        name: username,
        isHost: true,
        connected: true,
      };

      const roomState: RoomState = {
        code,
        hostUserId: userId,
        hostSocketId: socket.id,
        movieMeta: payload.movieMeta || {},
        participants: [hostParticipant],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 1,
          isPlaying: false,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: userId,
        },
      };

      activeRooms.set(code, roomState);
      socket.join(code);

      socket.emit('room:create_success', {
        code,
        isHost: true,
        roomState,
      });

      io.to(code).emit('room:state', roomState);
      socket.emit('playback:state', roomState.playerState);
    });

    // Room Join Handler
    socket.on('room:join', (payload: {
      roomCode: string;
      userId?: string;
      username?: string;
      avatar?: any;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      let room = activeRooms.get(code);

      if (!room) {
        const userId = payload.userId || `user_${cryptoUtils.generateId(6)}`;
        const username = payload.username || 'Host';
        const hostParticipant: RoomParticipant = {
          id: userId,
          socketId: socket.id,
          userId,
          name: username,
          isHost: true,
          connected: true,
        };
        room = {
          code,
          hostUserId: userId,
          hostSocketId: socket.id,
          movieMeta: {},
          participants: [hostParticipant],
          isLocked: false,
          createdAt: Date.now(),
          playerState: {
            stateVersion: 1,
            isPlaying: false,
            position: 0,
            playbackRate: 1.0,
            serverTime: Date.now(),
            hostUserId: userId,
          },
        };
        activeRooms.set(code, room);
      }

      if (room.isLocked) {
        socket.emit('room:error', { message: 'Room is currently locked by host.' });
        return;
      }

      const userId = payload.userId || `user_${cryptoUtils.generateId(6)}`;
      const username = payload.username || 'Watcher';
      const isHost = room.hostUserId === userId || room.participants.length === 0;

      if (isHost) {
        room.hostSocketId = socket.id;
        room.hostUserId = userId;
        room.playerState.hostUserId = userId;
      }

      // Check if user is reconnecting (duplicate prevention)
      let existing = room.participants.find((p) => p.id === userId || p.socketId === socket.id);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        existing.isHost = isHost;
      } else {
        const participant: RoomParticipant = {
          id: userId,
          socketId: socket.id,
          userId,
          name: username,
          isHost,
          connected: true,
          avatar: payload.avatar,
        };
        room.participants.push(participant);
      }

      socket.join(code);

      socket.emit('room:join_success', {
        code,
        isHost,
        roomState: room,
        movieMeta: room.movieMeta,
      });

      socket.to(code).emit('room:member_joined', {
        userId,
        socketId: socket.id,
        name: username,
        isHost,
      });

      io.to(code).emit('room:state', room);

      // Immediately send current authoritative playback state to joined member
      socket.emit('playback:state', room.playerState);
    });

    // Sub-Phase 4B: Authoritative Playback Command Handler
    socket.on('playback:command', (payload: {
      roomCode: string;
      action: 'play' | 'pause' | 'seek' | 'rate';
      position: number;
      playbackRate?: number;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) return;

      // Host Authority Validation
      const isHost = room.hostSocketId === socket.id;
      if (!isHost) {
        socket.emit('playback:rejected', {
          reason: 'Only the host has playback authority.',
          action: payload.action,
        });
        return;
      }

      // Increment monotonically increasing state version
      room.playerState.stateVersion++;
      room.playerState.serverTime = Date.now();
      room.playerState.position = Math.max(0, payload.position);
      if (payload.playbackRate !== undefined && payload.playbackRate > 0) {
        room.playerState.playbackRate = payload.playbackRate;
      }

      switch (payload.action) {
        case 'play':
          room.playerState.isPlaying = true;
          break;
        case 'pause':
          room.playerState.isPlaying = false;
          break;
        case 'seek':
          // Keep current playing/paused state
          break;
        case 'rate':
          if (payload.playbackRate !== undefined) {
            room.playerState.playbackRate = payload.playbackRate;
          }
          break;
      }

      // Broadcast authoritative state to entire room (including host for confirmation)
      io.to(code).emit('playback:state', room.playerState);
    });

    // Sub-Phase 4B: Periodic / On-demand Sync Request
    socket.on('playback:request_sync', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) return;

      socket.emit('playback:state', room.playerState);
    });

    // Realtime Chat Message Relay with Validation
    socket.on('chat:message', (payload: { roomCode: string; message: any }) => {
      if (!payload || typeof payload !== 'object') return;
      const code = (payload.roomCode || '').toUpperCase().trim();
      if (!activeRooms.has(code)) return;

      const msg = payload.message;
      if (!msg || typeof msg !== 'object') return;
      const rawText = typeof msg.text === 'string' ? msg.text : (typeof msg.message === 'string' ? msg.message : '');
      const text = rawText.trim();
      if (!text || text.length > 1000) return;

      const name = typeof msg.userName === 'string' ? msg.userName : (typeof msg.participantName === 'string' ? msg.participantName : 'User');

      const sanitizedMessage = {
        id: typeof msg.id === 'string' && msg.id.length <= 64 ? msg.id : `msg_${Date.now()}`,
        userId: typeof msg.userId === 'string' && msg.userId.length <= 64 ? msg.userId : 'anon',
        userName: name.slice(0, 50),
        participantName: name.slice(0, 50),
        text,
        message: text,
        time: typeof msg.time === 'string' ? msg.time.slice(0, 10) : undefined,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
      };

      socket.to(code).emit('chat:message', sanitizedMessage);
    });

    // Realtime Emoji Reaction Relay with Validation & Rate Limiting
    socket.on('room:reaction', (payload: { roomCode: string; reaction: any }) => {
      if (!payload || typeof payload !== 'object') return;
      const code = (payload.roomCode || '').toUpperCase().trim();
      if (!activeRooms.has(code)) return;

      // Rate limit: max 10 reactions per 2 seconds per socket
      const now = Date.now();
      const rl = reactionRateLimits.get(socket.id) || { count: 0, resetTime: now + 2000 };
      if (now > rl.resetTime) {
        rl.count = 0;
        rl.resetTime = now + 2000;
      }
      rl.count++;
      reactionRateLimits.set(socket.id, rl);
      if (rl.count > 10) return;

      const reaction = payload.reaction;
      if (!reaction || typeof reaction !== 'object') return;
      const emoji = typeof reaction.emoji === 'string' ? reaction.emoji.trim() : '';
      if (!emoji || emoji.length > 16) return;

      const name = typeof reaction.senderName === 'string' ? reaction.senderName : (typeof reaction.userName === 'string' ? reaction.userName : undefined);

      const sanitizedReaction = {
        id: typeof reaction.id === 'string' && reaction.id.length <= 64 ? reaction.id : `rx_${now}`,
        emoji,
        userName: name ? name.slice(0, 50) : undefined,
        senderName: name ? name.slice(0, 50) : undefined,
        x: typeof reaction.x === 'number' ? reaction.x : undefined,
        y: typeof reaction.y === 'number' ? reaction.y : undefined,
      };

      socket.to(code).emit('room:reaction', sanitizedReaction);
    });

    // Phase 5A: WebRTC Voice Signaling
    socket.on('voice:join', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      socket.to(code).emit('voice:user_joined', { socketId: socket.id });
    });

    socket.on('voice:offer', (payload: { roomCode: string; target: string; offer: any }) => {
      io.to(payload.target).emit('voice:offer', {
        from: socket.id,
        offer: payload.offer,
      });
    });

    socket.on('voice:answer', (payload: { target: string; answer: any }) => {
      io.to(payload.target).emit('voice:answer', {
        from: socket.id,
        answer: payload.answer,
      });
    });

    socket.on('voice:ice_candidate', (payload: { target: string; candidate: any }) => {
      io.to(payload.target).emit('voice:ice_candidate', {
        from: socket.id,
        candidate: payload.candidate,
      });
    });

    socket.on('voice:leave', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      socket.to(code).emit('voice:user_left', { socketId: socket.id });
    });

    // Room Leave Handler
    socket.on('room:leave', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) return;

      socket.to(code).emit('voice:user_left', { socketId: socket.id });

      const idx = room.participants.findIndex((p) => p.socketId === socket.id);
      if (idx !== -1) {
        const removed = room.participants.splice(idx, 1)[0];
        socket.leave(code);

        socket.to(code).emit('room:member_left', {
          userId: removed.id,
          socketId: socket.id,
          name: removed.name,
        });

        // Reassign host if host left
        if (room.hostSocketId === socket.id && room.participants.length > 0) {
          room.hostSocketId = room.participants[0].socketId;
          room.hostUserId = room.participants[0].id;
          room.participants[0].isHost = true;
          room.playerState.hostUserId = room.hostUserId;
        }

        if (room.participants.length === 0) {
          activeRooms.delete(code);
        } else {
          io.to(code).emit('room:state', room);
        }
      }
    });

    // Disconnect Handler
    socket.on('disconnect', () => {
      reactionRateLimits.delete(socket.id);
      for (const [code, room] of activeRooms.entries()) {
        const p = room.participants.find((p) => p.socketId === socket.id);
        if (p) {
          p.connected = false;
          socket.to(code).emit('voice:user_left', { socketId: socket.id });
          socket.to(code).emit('room:member_left', { socketId: socket.id, name: p.name });

          const activeMembers = room.participants.filter((m) => m.connected);
          if (activeMembers.length === 0) {
            activeRooms.delete(code);
          } else {
            io.to(code).emit('room:state', room);
          }
          break;
        }
      }
    });
  });
}
