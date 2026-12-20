import crypto from 'crypto';
import { Server, Socket } from 'socket.io';
import { cryptoUtils } from '../utils/crypto.utils.js';
import { MovieRepository } from '../repositories/movie.repository.js';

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
  sourceType?: 'upload' | 'url' | 'local' | 'lan' | 'youtube';
  provider?: string;
  videoId?: string;
  originalUrl?: string;
  manifestUrl?: string;
  videoUrl?: string;
  processingStatus?: string;
  isOriginalPlayable?: boolean;
  isInstantPlayReady?: boolean;
  playableUrl?: string;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrackData[];
}

export const ALLOWED_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackRate = typeof ALLOWED_PLAYBACK_RATES[number];

export function isValidPlaybackRate(rate: any): rate is PlaybackRate {
  return (
    typeof rate === 'number' &&
    Number.isFinite(rate) &&
    (ALLOWED_PLAYBACK_RATES as readonly number[]).includes(rate)
  );
}

export interface AuthoritativePlayerState {
  stateVersion: number;
  isPlaying: boolean;
  position: number;
  playbackRate: number;
  serverTime: number;
  hostUserId?: string;
  movieId?: string;
  movieVersion?: number;
}

export interface ScreeningItem {
  id: string;
  movieId: string;
  movieName?: string;
  title?: string;
  duration?: number;
  posterUrl?: string;
  sourceType: 'upload' | 'url' | 'local' | 'lan' | 'youtube';
  provider?: string;
  videoId?: string;
  originalUrl?: string;
  manifestUrl?: string;
  videoUrl?: string;
  isMainMovie?: boolean;
  order?: number;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrackData[];
}

export interface ScreeningSession {
  id: string;
  name?: string;
  items: ScreeningItem[];
  currentIndex: number;
  isActive: boolean;
  isComplete: boolean;
  stateVersion: number;
  mainMovieIndex: number;
}

export interface RoomState {
  code: string;
  hostUserId: string;
  hostSocketId: string;
  movieMeta: RoomMovieMeta;
  movieVersion?: number;
  participants: RoomParticipant[];
  isLocked: boolean;
  createdAt: number;
  playerState: AuthoritativePlayerState;
  screening?: ScreeningSession | null;
}

export const activeRooms = new Map<string, RoomState>();
const reactionRateLimits = new Map<string, { count: number; resetTime: number }>();
const hostDisconnectTimers = new Map<string, NodeJS.Timeout>();

const ROOM_CODE_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function generateRoomCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_CODE_CHARS[bytes[i] % ROOM_CODE_CHARS.length];
  }
  return code;
}

export function isMovieInActiveRoom(movieId: string): { inUse: boolean; roomCode?: string } {
  if (!movieId) return { inUse: false };
  for (const [code, room] of activeRooms.entries()) {
    const matchesMovie = room.movieMeta?.movieId === movieId || room.playerState?.movieId === movieId;
    const inScreening = Array.isArray(room.screening?.items) && room.screening.items.some((item) => item.movieId === movieId);
    const hasConnectedUsers = Array.isArray(room.participants) && room.participants.some((p) => p.connected);
    if ((matchesMovie || inScreening) && hasConnectedUsers) {
      return { inUse: true, roomCode: code };
    }
  }
  return { inUse: false };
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
        movieVersion: 1,
        participants: [hostParticipant],
        isLocked: false,
        createdAt: Date.now(),
        screening: (payload as any).screening || null,
        playerState: {
          stateVersion: 1,
          isPlaying: false,
          position: 0,
          playbackRate: 1.0,
          serverTime: Date.now(),
          hostUserId: userId,
          movieId: payload.movieMeta?.movieId,
          movieVersion: 1,
        },
      };

      activeRooms.set(code, roomState);
      socket.join(code);

      socket.emit('room:create_success', {
        code,
        isHost: true,
        roomState,
        screening: roomState.screening || null,
      });

      io.to(code).emit('room:state', roomState);
      socket.emit('playback:state', roomState.playerState);
      if (roomState.screening) {
        socket.emit('room:screening_state', roomState.screening);
      }
    });

    // Room Join Handler
    socket.on('room:join', (payload: {
      roomCode: string;
      userId?: string;
      username?: string;
      avatar?: any;
      movieMeta?: RoomMovieMeta;
      screening?: ScreeningSession | null;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      let room = activeRooms.get(code);

      const sanitizeMovieMeta = (meta?: RoomMovieMeta): RoomMovieMeta => {
        if (!meta) return {};
        // If local file, do not distribute browser-local blob URLs across the network
        if (meta.sourceType === 'local') {
          return {
            ...meta,
            videoUrl: undefined,
          };
        }
        return meta;
      };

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
          movieMeta: sanitizeMovieMeta(payload.movieMeta),
          movieVersion: 1,
          participants: [hostParticipant],
          isLocked: false,
          createdAt: Date.now(),
          screening: payload.screening || null,
          playerState: {
            stateVersion: 1,
            isPlaying: false,
            position: 0,
            playbackRate: 1.0,
            serverTime: Date.now(),
            hostUserId: userId,
            movieId: payload.movieMeta?.movieId,
            movieVersion: 1,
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
        if (hostDisconnectTimers.has(code)) {
          clearTimeout(hostDisconnectTimers.get(code)!);
          hostDisconnectTimers.delete(code);
        }
        if (payload.movieMeta && (payload.movieMeta.sourceType || payload.movieMeta.manifestUrl || payload.movieMeta.videoUrl)) {
          room.movieMeta = sanitizeMovieMeta(payload.movieMeta);
        }
        if (payload.screening && !room.screening) {
          room.screening = payload.screening;
        }
      } else if (payload.movieMeta && !room.movieMeta.sourceType && (payload.movieMeta.sourceType || payload.movieMeta.manifestUrl || payload.movieMeta.videoUrl)) {
        room.movieMeta = sanitizeMovieMeta(payload.movieMeta);
      }

      // Check if user is reconnecting (duplicate prevention)
      let existing = room.participants.find((p) => p.id === userId || (p.userId && p.userId === userId) || p.socketId === socket.id);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        existing.isHost = isHost;
        existing.name = username;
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
        screening: room.screening || null,
      });

      if (room.screening) {
        socket.emit('room:screening_state', room.screening);
      }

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

    // Room Set Movie Handler (Host Authoritative with Ownership, Readiness & No-Op Checks)
    socket.on('room:set_movie', async (payload: {
      roomCode: string;
      movieMeta: RoomMovieMeta;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) {
        socket.emit('error', { message: 'Room not found.', code: 'ROOM_NOT_FOUND' });
        return;
      }

      // 1. Authoritative Host Authority Validation
      const isHost = room.hostSocketId === socket.id;
      if (!isHost) {
        socket.emit('room:set_movie_error', {
          message: 'Only the host has authority to change the movie.',
          code: 'UNAUTHORIZED',
        });
        socket.emit('error', {
          message: 'Only the host has authority to change the movie.',
          code: 'UNAUTHORIZED',
        });
        return;
      }

      const meta = payload.movieMeta || {};

      // 2. Same Movie Selection Check (No-Op)
      const isSameMovie =
        room.movieMeta &&
        room.movieMeta.sourceType === meta.sourceType &&
        ((meta.movieId && room.movieMeta.movieId === meta.movieId) ||
          (meta.videoId && room.movieMeta.videoId === meta.videoId) ||
          (meta.videoUrl && room.movieMeta.videoUrl === meta.videoUrl));

      if (isSameMovie) {
        socket.emit('room:set_movie_noop', {
          message: 'This movie is already playing in the room.',
        });
        return;
      }

      // 3. Uploaded Movie Validation: Check Readiness and Ownership in Database
      if (meta.sourceType === 'upload' && meta.movieId) {
        try {
          const movieRecord = await MovieRepository.findById(meta.movieId);
          if (!movieRecord) {
            socket.emit('room:set_movie_error', {
              message: 'Movie not found in catalog.',
              code: 'MOVIE_NOT_FOUND',
            });
            socket.emit('error', {
              message: 'Movie not found in catalog.',
              code: 'MOVIE_NOT_FOUND',
            });
            return;
          }

          // Check readiness: must be ready_adaptive, ready_original_only, playable, is_instant_play_ready, or is_original_playable
          const isPlayable =
            movieRecord.processing_status === 'ready_adaptive' ||
            movieRecord.processing_status === 'ready_original_only' ||
            movieRecord.processing_status === 'playable' ||
            Boolean(movieRecord.is_instant_play_ready) ||
            Boolean(movieRecord.is_original_playable);

          if (!isPlayable) {
            socket.emit('room:set_movie_error', {
              message: 'Movie is still processing or has failed. Please select a playable movie.',
              code: 'MOVIE_NOT_READY',
            });
            socket.emit('error', {
              message: 'Movie is still processing or has failed. Please select a playable movie.',
              code: 'MOVIE_NOT_READY',
            });
            return;
          }

          // Check ownership: cannot select another user's movie if user_id is set
          if (
            movieRecord.user_id &&
            room.hostUserId &&
            movieRecord.user_id !== room.hostUserId
          ) {
            socket.emit('room:set_movie_error', {
              message: 'You are not authorized to select a movie owned by another user.',
              code: 'FORBIDDEN',
            });
            socket.emit('error', {
              message: 'You are not authorized to select a movie owned by another user.',
              code: 'FORBIDDEN',
            });
            return;
          }
        } catch (dbErr) {
          console.warn('[RoomSocket] Error verifying movie in repository:', dbErr);
        }
      }

      // 4. Atomically Update Movie Metadata & Increment Movie Version
      if (room.screening) {
        room.screening = null;
        io.to(code).emit('room:screening_ended', { message: 'Screening ended because a single movie was selected.' });
      }
      const safeMeta = meta.sourceType === 'local' ? { ...meta, videoUrl: undefined } : meta;
      room.movieMeta = safeMeta;
      room.movieVersion = (room.movieVersion || 1) + 1;

      // 5. Reset Shared Playback State to Paused at Timestamp 0:00
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: false,
        position: 0,
        playbackRate: 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: safeMeta.movieId,
        movieVersion: room.movieVersion,
      };

      console.log(`[RoomSocket] Room ${code} switched movie to "${safeMeta.movieName || safeMeta.movieId}" (v${room.movieVersion})`);

      // 6. Broadcast Updated Room State, Playback State, and Movie Changed Event
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
      });
    });

    // =========================================================================
    // THEATRE PRE-SHOW / SCREENING QUEUE SOCKET HANDLERS (Host Authoritative)
    // =========================================================================

    // 1. Start Screening
    socket.on('room:start_screening', async (payload: {
      roomCode: string;
      items: ScreeningItem[];
      name?: string;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) {
        socket.emit('room:screening_error', { message: 'Room not found.' });
        return;
      }

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only the host can start a screening queue.', code: 'UNAUTHORIZED' });
        return;
      }

      if (!Array.isArray(payload.items) || payload.items.length === 0) {
        socket.emit('room:screening_error', { message: 'Screening queue must contain at least one video.', code: 'INVALID_QUEUE' });
        return;
      }

      // Validate items and verify readiness of uploaded items
      const sanitizedItems: ScreeningItem[] = [];
      for (const item of payload.items) {
        if (!item.movieId || !item.sourceType) {
          socket.emit('room:screening_error', { message: 'One or more items in the screening queue are invalid.', code: 'INVALID_ITEM' });
          return;
        }

        if (item.sourceType === 'upload') {
          try {
            const record = await MovieRepository.findById(item.movieId);
            if (!record) {
              socket.emit('room:screening_error', { message: `Movie "${item.movieName || item.movieId}" not found in catalog.`, code: 'MOVIE_NOT_FOUND' });
              return;
            }
            const isItemPlayable =
              record.processing_status === 'ready_adaptive' ||
              record.processing_status === 'ready_original_only' ||
              Boolean(record.is_original_playable);

            if (!isItemPlayable) {
              socket.emit('room:screening_error', { message: `Movie "${item.movieName}" is not ready for playback.`, code: 'MOVIE_NOT_READY' });
              return;
            }
          } catch (err) {
            console.warn('[RoomSocket] Error verifying screening item:', err);
          }
        }

        sanitizedItems.push({
          ...item,
          videoUrl: item.sourceType === 'local' ? undefined : item.videoUrl,
        });
      }

      const mainIndex = sanitizedItems.findIndex((i) => i.isMainMovie);
      const session: ScreeningSession = {
        id: `scr_${Date.now()}_${cryptoUtils.generateId(6)}`,
        name: payload.name?.trim() || 'Pre-Show Screening',
        items: sanitizedItems,
        currentIndex: 0,
        isActive: true,
        isComplete: false,
        stateVersion: 1,
        mainMovieIndex: mainIndex >= 0 ? mainIndex : sanitizedItems.length - 1,
      };

      room.screening = session;

      const firstItem = sanitizedItems[0];
      room.movieMeta = {
        movieId: firstItem.movieId,
        movieName: firstItem.movieName,
        sourceType: firstItem.sourceType,
        provider: firstItem.provider,
        videoId: firstItem.videoId,
        originalUrl: firstItem.originalUrl,
        manifestUrl: firstItem.manifestUrl,
        videoUrl: firstItem.videoUrl,
        subtitles: firstItem.subtitles,
        audioTracks: firstItem.audioTracks,
      };

      room.movieVersion = (room.movieVersion || 1) + 1;
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: room.playerState.playbackRate || 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: firstItem.movieId,
        movieVersion: room.movieVersion,
      };

      console.log(`[RoomSocket] Room ${code} started screening queue "${session.name}" with ${session.items.length} items`);

      io.to(code).emit('room:screening_state', room.screening);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
        changedBy: { username: room.participants.find((p) => p.socketId === socket.id)?.name || 'Host' },
      });
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
    });

    // 2. Advance Screening to Next Item
    socket.on('room:screening_advance', (payload: {
      roomCode: string;
      screeningId: string;
      expectedIndex: number;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room || !room.screening) return;

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only host can advance screening.', code: 'UNAUTHORIZED' });
        return;
      }

      if (room.screening.id !== payload.screeningId || room.screening.currentIndex !== payload.expectedIndex) {
        console.debug(`[RoomSocket] Stale screening advance ignored (expected index ${payload.expectedIndex} vs ${room.screening.currentIndex})`);
        return;
      }

      const nextIndex = room.screening.currentIndex + 1;
      if (nextIndex >= room.screening.items.length) {
        // Screening Complete!
        room.screening.isComplete = true;
        room.screening.stateVersion++;
        room.playerState.isPlaying = false;
        room.playerState.stateVersion++;
        room.playerState.serverTime = Date.now();

        console.log(`[RoomSocket] Room ${code} screening completed.`);
        io.to(code).emit('room:screening_complete', { screeningId: room.screening.id });
        io.to(code).emit('room:screening_state', room.screening);
        io.to(code).emit('room:state', room);
        io.to(code).emit('playback:state', room.playerState);
        return;
      }

      // Advance to next item
      room.screening.currentIndex = nextIndex;
      room.screening.stateVersion++;

      const nextItem = room.screening.items[nextIndex];
      room.movieMeta = {
        movieId: nextItem.movieId,
        movieName: nextItem.movieName,
        sourceType: nextItem.sourceType,
        provider: nextItem.provider,
        videoId: nextItem.videoId,
        originalUrl: nextItem.originalUrl,
        manifestUrl: nextItem.manifestUrl,
        videoUrl: nextItem.videoUrl,
        subtitles: nextItem.subtitles,
        audioTracks: nextItem.audioTracks,
      };

      room.movieVersion = (room.movieVersion || 1) + 1;
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: room.playerState.playbackRate || 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: nextItem.movieId,
        movieVersion: room.movieVersion,
      };

      console.log(`[RoomSocket] Room ${code} advanced screening to item ${nextIndex}: "${nextItem.movieName}"`);
      io.to(code).emit('room:screening_state', room.screening);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
        changedBy: { username: room.participants.find((p) => p.socketId === socket.id)?.name || 'Host' },
      });
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
    });

    // 3. Previous Screening Item
    socket.on('room:screening_previous', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room || !room.screening) return;

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only host can navigate screening.', code: 'UNAUTHORIZED' });
        return;
      }

      if (room.screening.currentIndex <= 0) return;

      const prevIndex = room.screening.currentIndex - 1;
      room.screening.currentIndex = prevIndex;
      room.screening.isComplete = false;
      room.screening.stateVersion++;

      const prevItem = room.screening.items[prevIndex];
      room.movieMeta = {
        movieId: prevItem.movieId,
        movieName: prevItem.movieName,
        sourceType: prevItem.sourceType,
        provider: prevItem.provider,
        videoId: prevItem.videoId,
        originalUrl: prevItem.originalUrl,
        manifestUrl: prevItem.manifestUrl,
        videoUrl: prevItem.videoUrl,
        subtitles: prevItem.subtitles,
        audioTracks: prevItem.audioTracks,
      };

      room.movieVersion = (room.movieVersion || 1) + 1;
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: room.playerState.playbackRate || 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: prevItem.movieId,
        movieVersion: room.movieVersion,
      };

      io.to(code).emit('room:screening_state', room.screening);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
        changedBy: { username: room.participants.find((p) => p.socketId === socket.id)?.name || 'Host' },
      });
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
    });

    // 4. Jump to Specific Screening Item Index
    socket.on('room:screening_jump', (payload: { roomCode: string; targetIndex: number }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room || !room.screening) return;

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only host can jump screening.', code: 'UNAUTHORIZED' });
        return;
      }

      const targetIndex = payload.targetIndex;
      if (typeof targetIndex !== 'number' || targetIndex < 0 || targetIndex >= room.screening.items.length) {
        return;
      }

      room.screening.currentIndex = targetIndex;
      room.screening.isComplete = false;
      room.screening.stateVersion++;

      const item = room.screening.items[targetIndex];
      room.movieMeta = {
        movieId: item.movieId,
        movieName: item.movieName,
        sourceType: item.sourceType,
        provider: item.provider,
        videoId: item.videoId,
        originalUrl: item.originalUrl,
        manifestUrl: item.manifestUrl,
        videoUrl: item.videoUrl,
        subtitles: item.subtitles,
        audioTracks: item.audioTracks,
      };

      room.movieVersion = (room.movieVersion || 1) + 1;
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: room.playerState.playbackRate || 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: item.movieId,
        movieVersion: room.movieVersion,
      };

      io.to(code).emit('room:screening_state', room.screening);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
        changedBy: { username: room.participants.find((p) => p.socketId === socket.id)?.name || 'Host' },
      });
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
    });

    // 5. Replay Screening
    socket.on('room:screening_replay', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room || !room.screening) return;

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only host can replay screening.', code: 'UNAUTHORIZED' });
        return;
      }

      room.screening.currentIndex = 0;
      room.screening.isComplete = false;
      room.screening.stateVersion++;

      const firstItem = room.screening.items[0];
      room.movieMeta = {
        movieId: firstItem.movieId,
        movieName: firstItem.movieName,
        sourceType: firstItem.sourceType,
        provider: firstItem.provider,
        videoId: firstItem.videoId,
        originalUrl: firstItem.originalUrl,
        manifestUrl: firstItem.manifestUrl,
        videoUrl: firstItem.videoUrl,
        subtitles: firstItem.subtitles,
        audioTracks: firstItem.audioTracks,
      };

      room.movieVersion = (room.movieVersion || 1) + 1;
      room.playerState = {
        stateVersion: room.playerState.stateVersion + 1,
        isPlaying: true,
        position: 0,
        playbackRate: room.playerState.playbackRate || 1.0,
        serverTime: Date.now(),
        hostUserId: room.hostUserId,
        movieId: firstItem.movieId,
        movieVersion: room.movieVersion,
      };

      io.to(code).emit('room:screening_state', room.screening);
      io.to(code).emit('room:movie_changed', {
        movieMeta: room.movieMeta,
        movieVersion: room.movieVersion,
        playerState: room.playerState,
        changedBy: { username: room.participants.find((p) => p.socketId === socket.id)?.name || 'Host' },
      });
      io.to(code).emit('room:state', room);
      io.to(code).emit('playback:state', room.playerState);
    });

    // 6. End Screening
    socket.on('room:screening_end', (payload: { roomCode: string }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room || !room.screening) return;

      if (room.hostSocketId !== socket.id) {
        socket.emit('room:screening_error', { message: 'Only host can end screening.', code: 'UNAUTHORIZED' });
        return;
      }

      room.screening = null;
      console.log(`[RoomSocket] Room ${code} ended screening queue.`);

      io.to(code).emit('room:screening_ended', { message: 'Screening queue has ended.' });
      io.to(code).emit('room:state', room);
    });

    // Sub-Phase 4B: Authoritative Playback Command Handler
    socket.on('playback:command', (payload: {
      roomCode: string;
      action: 'play' | 'pause' | 'seek' | 'rate';
      position: number;
      playbackRate?: number;
      movieVersion?: number;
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

      // Stale Command Protection: Ignore commands targeting an older movie version
      if (
        payload.movieVersion !== undefined &&
        room.movieVersion !== undefined &&
        payload.movieVersion < room.movieVersion
      ) {
        console.debug(
          `[RoomSocket] Stale playback command dropped: payload v${payload.movieVersion} < room v${room.movieVersion}`
        );
        return;
      }

      // If action is rate, validate playbackRate strictly against ALLOWED_PLAYBACK_RATES
      if (payload.action === 'rate') {
        if (!isValidPlaybackRate(payload.playbackRate)) {
          socket.emit('playback:rejected', {
            reason: 'Invalid playback rate.',
            action: payload.action,
          });
          return;
        }
      }

      // Increment monotonically increasing state version
      room.playerState.stateVersion++;
      room.playerState.serverTime = Date.now();
      room.playerState.position = Math.max(0, payload.position);
      if (isValidPlaybackRate(payload.playbackRate)) {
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
          if (isValidPlaybackRate(payload.playbackRate)) {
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

    // Room Leave Handler (Voluntary departure)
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

        // Reassign host ONLY if host voluntarily left and other participants remain
        if (room.hostSocketId === socket.id && room.participants.length > 0) {
          room.hostSocketId = room.participants[0].socketId;
          room.hostUserId = room.participants[0].id;
          room.participants[0].isHost = true;
          room.playerState.hostUserId = room.hostUserId;
        }

        if (room.participants.length === 0) {
          if (hostDisconnectTimers.has(code)) {
            clearTimeout(hostDisconnectTimers.get(code)!);
            hostDisconnectTimers.delete(code);
          }
          activeRooms.delete(code);
        } else {
          io.to(code).emit('room:state', room);
        }
      }
    });

    // Room Kick Participant Handler (Host Authoritative Moderation)
    socket.on('room:kick_participant', (payload: {
      roomCode: string;
      targetUserId?: string;
      targetSocketId?: string;
    }) => {
      const code = (payload.roomCode || '').toUpperCase().trim();
      const room = activeRooms.get(code);
      if (!room) return;

      // Authoritative Host Verification: socket must be the host's active socket
      const isHost = room.hostSocketId === socket.id;
      if (!isHost) {
        socket.emit('room:error', {
          message: 'Only the host has authority to remove participants.',
          code: 'UNAUTHORIZED',
        });
        return;
      }

      // Locate target participant
      const targetIdx = room.participants.findIndex(
        (p) => (payload.targetSocketId && p.socketId === payload.targetSocketId) ||
               (payload.targetUserId && (p.id === payload.targetUserId || p.userId === payload.targetUserId))
      );

      if (targetIdx === -1) return;
      const target = room.participants[targetIdx];
      // Host cannot kick themselves
      if (target.isHost || target.id === room.hostUserId) return;

      // Remove from room participants
      room.participants.splice(targetIdx, 1);

      // Notify target client to navigate out
      io.to(target.socketId).emit('room:kicked', {
        message: 'You were removed from the room by the host.',
      });

      // Remove target socket from socket.io room
      const targetSocket = io.sockets.sockets.get(target.socketId);
      if (targetSocket) {
        targetSocket.leave(code);
      }

      // Broadcast voice and member departure
      socket.to(code).emit('voice:user_left', { socketId: target.socketId });
      socket.to(code).emit('room:member_left', {
        userId: target.id,
        socketId: target.socketId,
        name: target.name,
        kicked: true,
      });

      // Broadcast updated authoritative room state to remaining participants
      io.to(code).emit('room:state', room);
    });

    // Disconnect Handler
    socket.on('disconnect', () => {
      reactionRateLimits.delete(socket.id);
      for (const [code, room] of activeRooms.entries()) {
        const pIdx = room.participants.findIndex((p) => p.socketId === socket.id);
        if (pIdx !== -1) {
          const p = room.participants[pIdx];
          socket.to(code).emit('voice:user_left', { socketId: socket.id });
          socket.to(code).emit('room:member_left', { socketId: socket.id, userId: p.id, name: p.name });

          if (!p.isHost) {
            // Watcher disconnected (closed tab / refreshed / network lost)
            // Immediately remove watcher from presence so host sees watcher count decrease
            room.participants.splice(pIdx, 1);
          } else {
            // Host disconnected: mark disconnected and give 15s grace period for page refresh
            p.connected = false;
            if (hostDisconnectTimers.has(code)) {
              clearTimeout(hostDisconnectTimers.get(code)!);
            }
            const timer = setTimeout(() => {
              hostDisconnectTimers.delete(code);
              const curRoom = activeRooms.get(code);
              if (!curRoom) return;
              const activeMembers = curRoom.participants.filter((m) => m.connected);
              if (activeMembers.length === 0) {
                activeRooms.delete(code);
              }
            }, 15000);
            hostDisconnectTimers.set(code, timer);
          }

          const activeMembers = room.participants.filter((m) => m.connected);
          if (activeMembers.length === 0 && !room.participants.some((m) => m.isHost)) {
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
