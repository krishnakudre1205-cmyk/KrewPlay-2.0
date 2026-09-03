import { Server, Socket } from 'socket.io';
import { cryptoUtils } from '../utils/crypto.utils.js';

interface RoomParticipant {
  id: string;
  socketId: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  avatar?: any;
}

interface RoomState {
  code: string;
  participants: RoomParticipant[];
  hostSocketId: string;
  movieId?: string;
  movieName?: string;
  isLocked: boolean;
  playerState: {
    isPlaying: boolean;
    currentTime: number;
    playbackRate: number;
    lastUpdatedServerTime: number;
  };
}

const activeRooms = new Map<string, RoomState>();

export function setupRoomSocket(io: Server) {
  io.on('connection', (socket: Socket) => {
    console.log(`[Socket] Connected: ${socket.id}`);

    // NTP Server Clock Sync Ping
    socket.on('sync_ping', (data: { clientTime: number }) => {
      const serverTime = Date.now();
      socket.emit('sync_pong', {
        clientTime: data.clientTime,
        serverTime,
      });
    });

    // Room Join Handler
    socket.on('join_room', (payload: { roomCode: string; username: string; avatar?: any }) => {
      const { roomCode, username, avatar } = payload;
      const code = roomCode.toUpperCase();

      let room = activeRooms.get(code);

      if (!room) {
        // Create new room if it does not exist
        room = {
          code,
          participants: [],
          hostSocketId: socket.id,
          isLocked: false,
          playerState: {
            isPlaying: false,
            currentTime: 0,
            playbackRate: 1.0,
            lastUpdatedServerTime: Date.now(),
          },
        };
        activeRooms.set(code, room);
      }

      const isHost = room.participants.length === 0 || room.hostSocketId === socket.id;
      if (isHost) room.hostSocketId = socket.id;

      const participant: RoomParticipant = {
        id: socket.id,
        socketId: socket.id,
        name: username || 'Guest',
        isHost,
        connected: true,
        avatar,
      };

      room.participants.push(participant);
      socket.join(code);

      // Emit room state to joining client and all members
      socket.emit('room_state', {
        code,
        isHost,
        participants: room.participants,
        playerState: room.playerState,
        serverTime: Date.now(),
      });

      socket.to(code).emit('participant_joined', participant);
      console.log(`[Socket] ${username} joined room ${code}`);
    });

    // Authoritative Host Control Events
    socket.on('host_play_pause', (data: { isPlaying: boolean; currentTime: number }) => {
      // Find room user belongs to
      for (const [code, room] of activeRooms.entries()) {
        if (room.hostSocketId === socket.id) {
          room.playerState.isPlaying = data.isPlaying;
          room.playerState.currentTime = data.currentTime;
          room.playerState.lastUpdatedServerTime = Date.now();

          io.to(code).emit('player_state_updated', {
            ...room.playerState,
            serverTime: Date.now(),
          });
          break;
        }
      }
    });

    socket.on('host_seek', (data: { currentTime: number }) => {
      for (const [code, room] of activeRooms.entries()) {
        if (room.hostSocketId === socket.id) {
          room.playerState.currentTime = data.currentTime;
          room.playerState.lastUpdatedServerTime = Date.now();

          io.to(code).emit('player_state_updated', {
            ...room.playerState,
            serverTime: Date.now(),
          });
          break;
        }
      }
    });

    // Room Chat Handler
    socket.on('send_chat', (payload: { roomCode: string; message: string }) => {
      const { roomCode, message } = payload;
      const code = roomCode.toUpperCase();
      const room = activeRooms.get(code);
      if (!room) return;

      const sender = room.participants.find((p) => p.socketId === socket.id);
      const chatMsg = {
        id: cryptoUtils.generateId(8),
        participantName: sender ? sender.name : 'Watcher',
        message: message.substring(0, 500),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      io.to(code).emit('chat_message', chatMsg);
    });

    // Realtime Emoji Reaction Handler
    socket.on('send_reaction', (payload: { roomCode: string; emoji: string }) => {
      const { roomCode, emoji } = payload;
      const code = roomCode.toUpperCase();
      const room = activeRooms.get(code);
      if (!room) return;

      const sender = room.participants.find((p) => p.socketId === socket.id);
      const reaction = {
        id: cryptoUtils.generateId(8),
        emoji,
        senderName: sender ? sender.name : 'Watcher',
        x: Math.random() * 80 + 10,
        y: Math.random() * 60 + 20,
      };

      io.to(code).emit('emoji_reaction', reaction);
    });

    // WebRTC Voice Signaling Handlers
    socket.on('voice_offer', (data: { targetSocketId: string; offer: any }) => {
      io.to(data.targetSocketId).emit('voice_offer', {
        senderSocketId: socket.id,
        offer: data.offer,
      });
    });

    socket.on('voice_answer', (data: { targetSocketId: string; answer: any }) => {
      io.to(data.targetSocketId).emit('voice_answer', {
        senderSocketId: socket.id,
        answer: data.answer,
      });
    });

    socket.on('ice_candidate', (data: { targetSocketId: string; candidate: any }) => {
      io.to(data.targetSocketId).emit('ice_candidate', {
        senderSocketId: socket.id,
        candidate: data.candidate,
      });
    });

    // Disconnect Handler
    socket.on('disconnect', () => {
      for (const [code, room] of activeRooms.entries()) {
        const idx = room.participants.findIndex((p) => p.socketId === socket.id);
        if (idx !== -1) {
          const removed = room.participants.splice(idx, 1)[0];
          io.to(code).emit('participant_left', { socketId: socket.id, name: removed.name });

          // Re-assign host if host disconnected
          if (room.hostSocketId === socket.id && room.participants.length > 0) {
            room.hostSocketId = room.participants[0].socketId;
            room.participants[0].isHost = true;
            io.to(room.hostSocketId).emit('room_state', { code, isHost: true, participants: room.participants });
          }

          if (room.participants.length === 0) {
            activeRooms.delete(code);
          }
          break;
        }
      }
    });
  });
}
