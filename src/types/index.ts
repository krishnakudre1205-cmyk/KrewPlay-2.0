export type MovieSourceType = 'upload' | 'url' | 'local' | 'cloud' | 'p2p';

export interface User {
  id: string;
  username: string;
  email?: string;
  avatar?: {
    emoji: string;
    gradient: string;
  };
  createdAt?: string;
}

export interface MovieRendition {
  resolution: '360p' | '480p' | '720p' | '1080p' | 'original';
  bitrate: number;
  width?: number;
  height?: number;
  url: string;
}

export type ProcessingStatus =
  | 'uploaded'
  | 'processing'
  | 'ready_adaptive'
  | 'ready_original_only'
  | 'processing_failed';

export interface MovieSourceConfig {
  id: string;
  title: string;
  sourceType: MovieSourceType;
  sourceUrl?: string;
  manifestUrl?: string;
  processingStatus?: ProcessingStatus;
  localFile?: File;
  posterUrl?: string;
  renditions?: MovieRendition[];
}

export interface Movie {
  id: string;
  title: string;
  description?: string;
  duration?: number;
  posterUrl?: string;
  videoUrl: string;
  manifestUrl?: string;
  sourceType?: MovieSourceType;
  sourceUrl?: string;
  localFile?: File;
  isProcessing?: boolean;
  processingStatus?: ProcessingStatus;
  processingProgress?: number;
  renditions?: MovieRendition[];
  audioTracks?: { index: number; language?: string; title?: string; codec?: string }[];
  subtitleTracks?: { index: number; language?: string; title?: string; codec?: string; url?: string }[];
  fileSize?: number;
  createdAt?: string;
}

export interface Participant {
  id: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  avatar?: {
    emoji: string;
    gradient: string;
  };
}

export interface RoomData {
  code: string;
  participants: Participant[];
  movieId?: string;
  movieName?: string;
  movieUrl?: string;
  sourceType?: MovieSourceType;
  isLocked?: boolean;
  selectedAudioTrackIndex?: number;
  selectedSubtitleTrackIndex?: number;
  player?: {
    isPlaying: boolean;
    currentTime: number;
    playbackRate: number;
    lastUpdated: number;
  };
  theme?: string;
}

export interface ChatMessage {
  id: string;
  participantName: string;
  message: string;
  time: string;
  isSystem?: boolean;
}

export interface EmojiReaction {
  id: string;
  emoji: string;
  senderName: string;
  x: number;
  y: number;
}

export interface RoomMovieMeta {
  movieId?: string;
  movieName?: string;
  sourceType?: 'upload' | 'url' | 'local';
  manifestUrl?: string;
  videoUrl?: string;
}

export interface AuthoritativePlayerState {
  stateVersion: number;
  isPlaying: boolean;
  position: number;
  playbackRate: number;
  serverTime: number;
  hostUserId?: string;
}

export interface SyncTelemetryData {
  rtt: number;
  clockOffset: number;
  drift: number;
  correctionMode: 'none' | 'micro' | 'moderate' | 'hard_seek';
  playbackRate: number;
  targetTime: number;
  currentTime: number;
  stateVersion?: number;
}

export interface AbrQuality {
  resolution: string;
  bitrate: number;
  width?: number;
  height?: number;
  label: string;
}

export type VoiceState =
  | 'off'
  | 'requesting_permission'
  | 'permission_denied'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed';
