export type MovieSourceType = 'upload' | 'url' | 'local' | 'lan' | 'cloud' | 'p2p' | 'youtube';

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
  | 'playable'
  | 'ready_adaptive'
  | 'ready_original_only'
  | 'processing_failed';

export type ProcessingStage =
  | 'uploaded'
  | 'analyzing'
  | 'preparing_first_playable'
  | 'playable'
  | 'adaptive_processing'
  | 'ready_adaptive'
  | 'processing_failed';

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  src: string;
  kind?: 'subtitles' | 'captions';
  default?: boolean;
}

export interface AudioTrack {
  id: string;
  label: string;
  language: string;
  kind?: string;
  default?: boolean;
  role?: string;
  accessibility?: string;
  codec?: string;
}

export interface MovieSourceConfig {
  id: string;
  title: string;
  sourceType: MovieSourceType;
  provider?: 'youtube' | 'local' | 'upload' | 'url';
  videoId?: string;
  originalUrl?: string;
  sourceUrl?: string;
  manifestUrl?: string;
  processingStatus?: ProcessingStatus;
  processingStage?: ProcessingStage;
  firstPlayableEta?: string;
  fullDashEta?: string;
  encodingSpeed?: string;
  localFile?: File;
  posterUrl?: string;
  renditions?: MovieRendition[];
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  isOriginalPlayable?: boolean;
  isInstantPlayReady?: boolean;
  playableUrl?: string;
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
  processingStage?: ProcessingStage;
  firstPlayableEta?: string;
  fullDashEta?: string;
  encodingSpeed?: string;
  renditions?: MovieRendition[];
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  subtitleTracks?: { index: number; language?: string; title?: string; codec?: string; url?: string }[];
  fileSize?: number;
  isOriginalPlayable?: boolean;
  isInstantPlayReady?: boolean;
  playableUrl?: string;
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
  screening?: ScreeningSession | null;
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
  sourceType?: 'upload' | 'url' | 'local' | 'lan' | 'youtube';
  provider?: 'youtube' | 'local' | 'lan' | 'upload' | 'url';
  fileSize?: number;
  format?: string;
  /** Stream from My PC: local = same Wi-Fi, remote = Tailscale private network. */
  pcConnectionMode?: 'local' | 'remote';
  videoId?: string;
  originalUrl?: string;
  manifestUrl?: string;
  videoUrl?: string;
  processingStatus?: ProcessingStatus;
  processingStage?: ProcessingStage;
  firstPlayableEta?: string;
  fullDashEta?: string;
  encodingSpeed?: string;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
  isOriginalPlayable?: boolean;
  isInstantPlayReady?: boolean;
  playableUrl?: string;
  renditions?: MovieRendition[];
  movieVersion?: number;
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

export const ALLOWED_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackRate = typeof ALLOWED_PLAYBACK_RATES[number];

export interface ScreeningItem {
  id: string;
  movieId: string;
  movieName?: string;
  title?: string;
  duration?: number;
  posterUrl?: string;
  sourceType: MovieSourceType;
  provider?: string;
  videoId?: string;
  originalUrl?: string;
  manifestUrl?: string;
  videoUrl?: string;
  isMainMovie?: boolean;
  order?: number;
  subtitles?: SubtitleTrack[];
  audioTracks?: AudioTrack[];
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

