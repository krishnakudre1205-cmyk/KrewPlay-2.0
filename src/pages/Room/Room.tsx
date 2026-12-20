import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  MessageSquare,
  Users,
  Send,
  Mic,
  MicOff,
  AlertTriangle,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Tv,
  RotateCcw,
  RotateCw,
  Subtitles,
  Check,
  Maximize,
  Minimize,
  Gauge,
  SkipForward,
  SkipBack,
  Star,
  Film,
} from 'lucide-react';
import { TopBar } from '../../components/room/TopBar';
import { TheatreTopBar } from '../../components/room/TheatreTopBar';
import { ThemeParticles } from '../../components/room/ThemeParticles';
import { Avatar } from '../../components/room/Avatar';
import { socket } from '../../services/socket';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';
import { ChatMessage, EmojiReaction, SyncTelemetryData, AbrQuality, RoomMovieMeta, AuthoritativePlayerState, VoiceState, AudioTrack, ALLOWED_PLAYBACK_RATES, ScreeningSession } from '../../types';
import { ScreeningController } from '../../screening/ScreeningController';
import { VideoPlayer } from '../../components/player/VideoPlayer';
import { QualityMenu } from '../../components/player/QualityMenu';
import { ChangeMovieModal } from '../../components/room/ChangeMovieModal';
import { PlaybackSyncEngine } from '../../sync/PlaybackSyncEngine';
import { WebRtcVoiceEngine } from '../../services/voice/WebRtcVoiceEngine';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { IMovieSource } from '../../streaming/sources/MovieSource';
import { SyncPlaybackTarget } from '../../sync/SyncPlaybackTarget';
import { useAmbientLighting } from '../../hooks/useAmbientLighting';
import { SOCKET_URL, API_BASE_URL } from '../../config/api';
import { pingLanServer } from '../../streaming/lan/LanMediaClient';

const QUICK_EMOJIS = ['👍', '😂', '🍿', '⏸️', '▶️', '❤️', '😱', '👏', '🎉', '🔥'];

const QUICK_MESSAGES = [
  '👍 Nice!',
  '😂 LOL',
  '🍿 Ready?',
  '⏸ Pause',
  '▶ Play',
  '⏩ Skip +10',
  '⏪ Back 10',
  '🎉 Let\'s Go!',
];

const QUALITY_OPTIONS: AbrQuality[] = [
  { resolution: 'auto', bitrate: 0, label: 'Auto (ABR)' },
  { resolution: 'original', bitrate: 0, label: 'Original Source' },
  { resolution: '1080p', bitrate: 4500000, label: '1080p (FHD)' },
  { resolution: '720p', bitrate: 2500000, label: '720p (HD)' },
  { resolution: '480p', bitrate: 1200000, label: '480p (SD)' },
  { resolution: '360p', bitrate: 600000, label: '360p (LD)' },
];

export interface FullscreenNotification {
  id: string;
  type: 'chat' | 'reaction';
  senderName: string;
  content: string;
  timestamp: number;
}

import { AUTO_HIDE_DELAY } from '../../constants/player';
export { AUTO_HIDE_DELAY };

export default function Room() {
  const { id: roomCode } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playbackTargetRef = useRef<SyncPlaybackTarget | null>(null);
  const syncEngineRef = useRef<PlaybackSyncEngine | null>(null);

  // User & Room State
  const [currentUser] = useState(() => {
    const saved = localStorage.getItem('user') || localStorage.getItem('krewplay_user');
    return saved
      ? JSON.parse(saved)
      : { id: 'usr_' + Math.random().toString(36).substring(2, 8), username: 'Guest' + Math.floor(Math.random() * 1000) };
  });

  const [isHost, setIsHost] = useState(true);
  const [participants, setParticipants] = useState<any[]>([]);
  const [movieMeta, setMovieMeta] = useState<RoomMovieMeta | null>(() => {
    if (!roomCode) return null;
    const saved = localStorage.getItem(`room_movie_${roomCode}`);
    if (!saved) return null;
    try {
      let parsed = JSON.parse(saved);
      if (typeof parsed === 'string') parsed = JSON.parse(parsed);
      return parsed;
    } catch {
      return null;
    }
  });
  const [theme] = useState('default');
  const [isLocked, setIsLocked] = useState(false);
  const [lanReachable, setLanReachable] = useState<boolean | null>(null);
  const pcConnectionMode: 'local' | 'remote' = movieMeta?.pcConnectionMode === 'remote' ? 'remote' : 'local';
  const [theatreMode, setTheatreMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Phase 9.5: Dynamic Video Ambient Lighting Engine
  const ambientColors = useAmbientLighting(videoRef, {
    isEnabled: theatreMode && !isFullscreen,
  });

  useEffect(() => {
    (window as any).__theatreMode = theatreMode;
    (window as any).__setTheatreMode = setTheatreMode;
    (window as any).__ambientColors = ambientColors;
    return () => {
      delete (window as any).__theatreMode;
      delete (window as any).__setTheatreMode;
      delete (window as any).__ambientColors;
    };
  }, [theatreMode, ambientColors]);

  const [movieVersion, setMovieVersion] = useState<number>(1);
  const movieVersionRef = useRef<number>(1);
  const mediaGenerationRef = useRef<number>(1);
  const [showChangeMovieModal, setShowChangeMovieModal] = useState(false);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);

  // Fullscreen & Theatre Live Chat & Reaction Overlay State
  const [fullscreenNotifications, setFullscreenNotifications] = useState<FullscreenNotification[]>([]);
  const notifTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  const addFullscreenNotification = useCallback((type: 'chat' | 'reaction', senderName: string, content: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const newNotif: FullscreenNotification = {
      id,
      type,
      senderName,
      content,
      timestamp: Date.now(),
    };

    setFullscreenNotifications((prev) => {
      const next = [...prev, newNotif];
      if (next.length > 4) {
        const dropped = next.slice(0, next.length - 4);
        dropped.forEach((d) => {
          const t = notifTimersRef.current.get(d.id);
          if (t) {
            clearTimeout(t);
            notifTimersRef.current.delete(d.id);
          }
        });
        return next.slice(-4);
      }
      return next;
    });

    const durationMs = type === 'chat' ? 4000 : 3000;
    const timer = setTimeout(() => {
      setFullscreenNotifications((prev) => prev.filter((n) => n.id !== id));
      notifTimersRef.current.delete(id);
    }, durationMs);

    notifTimersRef.current.set(id, timer);
  }, []);

  // Cleanup notification timers on unmount
  useEffect(() => {
    const timers = notifTimersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    const fsDoc = document as any;
    const isCurrentlyFs = !!(
      document.fullscreenElement ||
      fsDoc.webkitFullscreenElement ||
      fsDoc.mozFullScreenElement ||
      fsDoc.msFullscreenElement
    );

    if (!isCurrentlyFs) {
      const target = playerContainerRef.current as any;
      if (target) {
        const reqFn =
          target.requestFullscreen ||
          target.webkitRequestFullscreen ||
          target.webkitRequestFullScreen ||
          target.mozRequestFullScreen ||
          target.msRequestFullscreen;

        if (reqFn) {
          reqFn.call(target).catch((err: any) => {
            console.warn('[Room] Fullscreen request failed:', err);
          });
        }

        // Attempt mobile orientation lock if supported
        if (typeof screen !== 'undefined' && screen.orientation && (screen.orientation as any).lock) {
          try {
            (screen.orientation as any).lock('landscape').catch(() => {
              // Silently ignore if rejected by user or browser policy
            });
          } catch {}
        }
      }
    } else {
      const exitFn =
        document.exitFullscreen ||
        fsDoc.webkitExitFullscreen ||
        fsDoc.mozCancelFullScreen ||
        fsDoc.msExitFullscreen;

      if (exitFn) {
        exitFn.call(document).catch(() => {});
      }

      // Unlock orientation if previously locked
      if (typeof screen !== 'undefined' && screen.orientation && (screen.orientation as any).unlock) {
        try {
          (screen.orientation as any).unlock();
        } catch {}
      }
    }
  }, []);

  // Listen for fullscreen change events across standard and vendor prefixes
  useEffect(() => {
    const handleFsChange = () => {
      const fsDoc = document as any;
      const fsElem =
        document.fullscreenElement ||
        fsDoc.webkitFullscreenElement ||
        fsDoc.mozFullScreenElement ||
        fsDoc.msFullscreenElement;

      const isFs = Boolean(
        fsElem && (fsElem === playerContainerRef.current || playerContainerRef.current?.contains(fsElem))
      );
      setIsFullscreen(isFs);

      if (!isFs) {
        // Unlock orientation if previously locked
        if (typeof screen !== 'undefined' && screen.orientation && (screen.orientation as any).unlock) {
          try {
            (screen.orientation as any).unlock();
          } catch {}
        }
      }
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('mozfullscreenchange', handleFsChange);
    document.addEventListener('MSFullscreenChange', handleFsChange);

    (window as any).__setIsFullscreen = setIsFullscreen;
    (window as any).__addFullscreenNotification = addFullscreenNotification;

    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('mozfullscreenchange', handleFsChange);
      document.removeEventListener('MSFullscreenChange', handleFsChange);
      delete (window as any).__setIsFullscreen;
      delete (window as any).__addFullscreenNotification;
    };
  }, [addFullscreenNotification]);

  // Expose reactive isFullscreen state for automated verification
  useEffect(() => {
    (window as any).__isFullscreen = isFullscreen;
    return () => {
      delete (window as any).__isFullscreen;
    };
  }, [isFullscreen]);

  // Register theatre mode exit for Android back button
  useEffect(() => {
    if (theatreMode) {
      (window as any).__krewplayExitTheatre = () => {
        setTheatreMode(false);
        return true;
      };
      return () => {
        delete (window as any).__krewplayExitTheatre;
      };
    }
  }, [theatreMode]);

  // Playback & UI State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [selectedQuality, setSelectedQuality] = useState<AbrQuality>(QUALITY_OPTIONS[0]);
  const [activeAbrResolution, setActiveAbrResolution] = useState<string | null>(null);
  const [availableRepresentations, setAvailableRepresentations] = useState<string[]>([]);

  useEffect(() => {
    (window as any).__selectedQuality = selectedQuality;
    (window as any).__setSelectedQuality = setSelectedQuality;
    (window as any).__activeAbrResolution = activeAbrResolution;
    (window as any).__availableRepresentations = availableRepresentations;
    return () => {
      delete (window as any).__selectedQuality;
      delete (window as any).__setSelectedQuality;
      delete (window as any).__activeAbrResolution;
      delete (window as any).__availableRepresentations;
    };
  }, [selectedQuality, activeAbrResolution, availableRepresentations]);

  // Scrubbing & Seeking State
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const isScrubbingRef = useRef(false);
  const scrubTimeRef = useRef<number | null>(null);
  const lastSeekSentRef = useRef<{ target: number; time: number }>({ target: -1, time: 0 });
  const lastPlayActionSentRef = useRef<{ action: string; time: number }>({ action: '', time: 0 });

  // Sidebar & Controls State
  const [activeTab, setActiveTab] = useState<'chat' | 'watchers'>('chat');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [reactions, setReactions] = useState<EmojiReaction[]>([]);
  const [showSyncHud, setShowSyncHud] = useState(false);

  // Phase 5A: Real WebRTC Voice Engine State
  const voiceEngineRef = useRef<WebRtcVoiceEngine | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceState>('off');
  const [isVoiceMuted, setIsVoiceMuted] = useState(false);

  // Phase 5D: Subtitle Presentation State (Local Presentation Preference)
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);

  useEffect(() => {
    (window as any).__selectedSubtitleId = selectedSubtitleId;
    (window as any).__setSelectedSubtitleId = setSelectedSubtitleId;
    return () => {
      delete (window as any).__selectedSubtitleId;
      delete (window as any).__setSelectedSubtitleId;
    };
  }, [selectedSubtitleId]);

  // Phase 5E: Audio Track Presentation State (Local Presentation Preference)
  const [availableAudioTracks, setAvailableAudioTracks] = useState<AudioTrack[]>([]);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [showAudioMenu, setShowAudioMenu] = useState(false);

  useEffect(() => {
    (window as any).__availableAudioTracks = availableAudioTracks;
    (window as any).__selectedAudioTrackId = selectedAudioTrackId;
    (window as any).__setSelectedAudioTrackId = setSelectedAudioTrackId;
    return () => {
      delete (window as any).__availableAudioTracks;
      delete (window as any).__selectedAudioTrackId;
      delete (window as any).__setSelectedAudioTrackId;
    };
  }, [availableAudioTracks, selectedAudioTrackId]);

  // Playback Speed State (Host-Authoritative)
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);

  useEffect(() => {
    (window as any).__playbackRate = playbackRate;
    (window as any).__setPlaybackRate = setPlaybackRate;
    return () => {
      delete (window as any).__playbackRate;
      delete (window as any).__setPlaybackRate;
    };
  }, [playbackRate]);

  // Theatre Pre-Show / Screening Queue State
  const [screeningSession, setScreeningSession] = useState<ScreeningSession | null>(null);
  const [showScreeningQueue, setShowScreeningQueue] = useState(false);
  const [nowPlayingOverlay, setNowPlayingOverlay] = useState<{
    title: string;
    index: number;
    total: number;
    isMainMovie: boolean;
  } | null>(null);
  const nowPlayingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastScreeningAdvanceRef = useRef<{ sessionKey: string; time: number }>({ sessionKey: '', time: 0 });

  // YouTube-Style Auto-Hide Player Controls State
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const controlsHideTimerRef = useRef<NodeJS.Timeout | null>(null);

  const clearControlsTimer = useCallback(() => {
    if (controlsHideTimerRef.current) {
      clearTimeout(controlsHideTimerRef.current);
      controlsHideTimerRef.current = null;
    }
  }, []);

  const resetControlsTimer = useCallback(() => {
    clearControlsTimer();
    setIsControlsVisible(true);

    if (isPlaying && !isScrubbing && !showSubtitleMenu && !showAudioMenu && !showSpeedMenu && !showScreeningQueue) {
      controlsHideTimerRef.current = setTimeout(() => {
        setIsControlsVisible(false);
      }, AUTO_HIDE_DELAY);
    }
  }, [isPlaying, isScrubbing, showSubtitleMenu, showAudioMenu, showSpeedMenu, showScreeningQueue, clearControlsTimer]);

  // Compute effective controls visibility
  const areControlsVisible =
    !isPlaying ||
    isControlsVisible ||
    isScrubbing ||
    showSubtitleMenu ||
    showAudioMenu ||
    showSpeedMenu ||
    showScreeningQueue;

  useEffect(() => {
    (window as any).__isControlsVisible = areControlsVisible;
    (window as any).__resetControlsTimer = resetControlsTimer;
    (window as any).__AUTO_HIDE_DELAY = AUTO_HIDE_DELAY;
    return () => {
      delete (window as any).__isControlsVisible;
      delete (window as any).__resetControlsTimer;
      delete (window as any).__AUTO_HIDE_DELAY;
    };
  }, [areControlsVisible, resetControlsTimer]);

  // When playing state changes: start 3s timer on play, clear timer on pause
  useEffect(() => {
    if (!isPlaying) {
      clearControlsTimer();
      setIsControlsVisible(true);
    } else {
      resetControlsTimer();
    }
  }, [isPlaying, clearControlsTimer, resetControlsTimer]);

  // Keep controls visible while menus or scrubbing are active; restart timer when closed
  useEffect(() => {
    if (showSubtitleMenu || showAudioMenu || showSpeedMenu || showScreeningQueue || isScrubbing) {
      clearControlsTimer();
      setIsControlsVisible(true);
    } else if (isPlaying) {
      resetControlsTimer();
    }
  }, [showSubtitleMenu, showAudioMenu, showSpeedMenu, showScreeningQueue, isScrubbing, isPlaying, clearControlsTimer, resetControlsTimer]);

  // Cleanup auto-hide timer on unmount
  useEffect(() => {
    return () => {
      clearControlsTimer();
    };
  }, [clearControlsTimer]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
      resetControlsTimer();
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, [resetControlsTimer]);

  useEffect(() => {
    const engine = new WebRtcVoiceEngine(socket, (state, isMuted) => {
      setVoiceState(state);
      setIsVoiceMuted(isMuted);
    });
    if (roomCode) {
      engine.initialize(roomCode);
    }
    voiceEngineRef.current = engine;
    (window as any).__voiceEngine = engine;

    return () => {
      engine.leaveVoice();
      voiceEngineRef.current = null;
      if ((window as any).__voiceEngine === engine) {
        delete (window as any).__voiceEngine;
      }
    };
  }, [roomCode]);

  // Authoritative Sync Telemetry
  const [telemetry, setTelemetry] = useState<SyncTelemetryData>({
    rtt: 0,
    clockOffset: 0,
    drift: 0,
    correctionMode: 'none',
    playbackRate: 1.0,
    targetTime: 0,
    currentTime: 0,
    stateVersion: 1,
  });

  // Normalize media URLs to point directly to authoritative backend in production/remote
  const normalizeMediaUrl = (url?: string): string | undefined => {
    if (!url) return url;
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    const backendOrigin = SOCKET_URL ? SOCKET_URL.replace(/\/+$/, '') : API_BASE_URL.replace(/\/api\/?$/, '');
    if (url.startsWith('/storage/')) {
      return backendOrigin ? `${backendOrigin}${url}` : url;
    }
    if (url.includes(':5000')) {
      return backendOrigin ? url.replace(/^https?:\/\/[^/]+:5000/, backendOrigin) : url;
    }
    return url;
  };

  // Universal MovieSource computation
  const movieSource: IMovieSource = useMemo(() => {
    if (movieMeta?.sourceType === 'upload') {
      const isAdaptive = Boolean(movieMeta.manifestUrl);
      const isOriginalPlayable = movieMeta.isOriginalPlayable !== undefined ? movieMeta.isOriginalPlayable : true;
      const isInstantPlayReady = Boolean(movieMeta.isInstantPlayReady || isOriginalPlayable);
      const effectiveVideoUrl = movieMeta.playableUrl || movieMeta.videoUrl;
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || 'uploaded_movie',
        title: movieMeta.movieName || 'Uploaded Movie',
        sourceType: 'upload',
        sourceUrl: normalizeMediaUrl(effectiveVideoUrl) || '',
        manifestUrl: isAdaptive ? normalizeMediaUrl(movieMeta.manifestUrl) : undefined,
        processingStatus: isAdaptive ? 'ready_adaptive' : (movieMeta.processingStatus || 'ready_original_only'),
        processingStage: movieMeta.processingStage,
        firstPlayableEta: movieMeta.firstPlayableEta,
        fullDashEta: movieMeta.fullDashEta,
        encodingSpeed: movieMeta.encodingSpeed,
        isOriginalPlayable,
        isInstantPlayReady,
        playableUrl: normalizeMediaUrl(movieMeta.playableUrl),
        renditions: movieMeta.renditions || [],
        subtitles: movieMeta.subtitles || [],
        audioTracks: movieMeta.audioTracks || [],
      });
    }
    if (movieMeta?.sourceType === 'url') {
      return MovieSourceFactory.createSource({
        id: 'url_movie',
        title: movieMeta.movieName || 'Remote Stream',
        sourceType: 'url',
        sourceUrl: movieMeta.videoUrl || '',
        subtitles: movieMeta.subtitles || [],
        audioTracks: movieMeta.audioTracks || [],
      });
    }
    if (movieMeta?.sourceType === 'youtube') {
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || `yt_${movieMeta.videoId}`,
        title: movieMeta.movieName || 'YouTube Stream',
        sourceType: 'youtube',
        videoId: movieMeta.videoId,
        originalUrl: movieMeta.originalUrl || movieMeta.videoUrl,
        sourceUrl: movieMeta.videoUrl || movieMeta.originalUrl || '',
        subtitles: [],
        audioTracks: [],
      });
    }
    if (movieMeta?.sourceType === 'local') {
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || 'local_movie',
        title: movieMeta.movieName || 'Local File',
        sourceType: 'local',
        sourceUrl: movieMeta.videoUrl || '',
        subtitles: movieMeta.subtitles || [],
        audioTracks: movieMeta.audioTracks || [],
      });
    }
    if (movieMeta?.sourceType === 'lan') {
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || 'lan_movie',
        title: movieMeta.movieName || 'PC Stream',
        sourceType: 'lan',
        sourceUrl: movieMeta.videoUrl || '',
        subtitles: movieMeta.subtitles || [],
        audioTracks: movieMeta.audioTracks || [],
      });
    }
    // Default fallback sample stream
    return MovieSourceFactory.createSource({
      id: 'default_sample',
      title: 'Big Buck Bunny (Sample)',
      sourceType: 'url',
      sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      subtitles: movieMeta?.subtitles || [],
      audioTracks: movieMeta?.audioTracks || [],
    });
  }, [movieMeta]);

  // Stream from My PC: check from THIS device whether the host's PC server is reachable.
  // Watch-party sync only works when every participant can reach the host's PC server.
  useEffect(() => {
    if (movieMeta?.sourceType !== 'lan' || !movieMeta.videoUrl) {
      setLanReachable(null);
      return;
    }
    if (isHost) {
      setLanReachable(true);
      return;
    }
    let origin = '';
    try {
      origin = new URL(movieMeta.videoUrl).origin;
    } catch {
      origin = '';
    }
    if (!origin) {
      setLanReachable(false);
      return;
    }
    let cancelled = false;
    setLanReachable(null);
    pingLanServer(origin, { timeoutMs: 3500 }).then((result) => {
      if (!cancelled) setLanReachable(result.reachable);
    });
    return () => {
      cancelled = true;
    };
  }, [movieMeta?.sourceType, movieMeta?.videoUrl, isHost]);

  // Fetch updated subtitles and audio tracks from backend if uploaded movie
  useEffect(() => {
    if (movieMeta?.movieId && movieMeta.sourceType === 'upload') {
      apiClient.get(`/movies/${movieMeta.movieId}`)
        .then((res) => {
          if (res.data) {
            setMovieMeta((prev) =>
              prev
                ? {
                    ...prev,
                    isOriginalPlayable: res.data.isOriginalPlayable !== undefined ? res.data.isOriginalPlayable : prev.isOriginalPlayable,
                    isInstantPlayReady: res.data.isInstantPlayReady !== undefined ? res.data.isInstantPlayReady : prev.isInstantPlayReady,
                    playableUrl: res.data.playableUrl || prev.playableUrl,
                    videoUrl: res.data.playableUrl || prev.videoUrl,
                    manifestUrl: res.data.manifestUrl || prev.manifestUrl,
                    processingStatus: res.data.processingStatus || prev.processingStatus,
                    subtitles: res.data.subtitles?.length ? res.data.subtitles : prev.subtitles,
                    audioTracks: res.data.audioTracks?.length ? res.data.audioTracks : prev.audioTracks,
                    renditions: res.data.renditions || (res.data.renditions_json ? JSON.parse(res.data.renditions_json) : (prev as any)?.renditions),
                  }
                : prev
            );
            const rends = res.data.renditions || (res.data.renditions_json ? JSON.parse(res.data.renditions_json) : null);
            if (Array.isArray(rends) && rends.length > 0) {
              const resList = rends.map((r: any) => r.resolution).filter((r: string) => r && r !== 'original');
              if (resList.length > 0) {
                setAvailableRepresentations((prev) => Array.from(new Set([...prev, ...resList])));
              }
            }
          }
        })
        .catch(() => {});
    }
  }, [movieMeta?.movieId, movieMeta?.sourceType]);

  // Synchronize available representations from movieSource if defined
  useEffect(() => {
    const srcRends = (movieSource as any).getRenditions?.() || [];
    if (srcRends.length > 0) {
      const validRends = srcRends.filter((r: any) => r.resolution !== 'original').map((r: any) => r.resolution);
      if (validRends.length > 0) {
        setAvailableRepresentations((prev) => Array.from(new Set([...prev, ...validRends])));
      }
    }
  }, [movieSource]);

  // Synchronize available audio tracks from movieSource if defined
  useEffect(() => {
    const srcTracks = movieSource.getAudioTracks();
    if (srcTracks && srcTracks.length > 0) {
      setAvailableAudioTracks(srcTracks);
      if (!selectedAudioTrackId) {
        const def = srcTracks.find((t) => t.default) || srcTracks[0];
        setSelectedAudioTrackId(def.id);
      }
    }
  }, [movieSource]);

  // Initialize Socket and Sync Engine
  useEffect(() => {
    if (!roomCode) return;

    socket.emit('room:join', {
      roomCode,
      userId: currentUser.id || `user_${Math.random().toString(36).substring(2, 8)}`,
      username: currentUser.username,
      movieMeta: movieMeta || undefined,
    });

    socket.on('room:state', (data) => {
      setParticipants(data.participants || []);
      if (data.screening !== undefined) {
        setScreeningSession(data.screening);
      }
      if (data.movieVersion && data.movieVersion !== movieVersionRef.current) {
        movieVersionRef.current = data.movieVersion;
        setMovieVersion(data.movieVersion);
        mediaGenerationRef.current += 1;
        syncEngineRef.current?.setMovieVersion(data.movieVersion);
        syncEngineRef.current?.resetPlaybackState();
      }
      if (data.movieMeta) {
        let meta = data.movieMeta;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch {}
        }
        if (meta && (meta.sourceType || meta.videoUrl || meta.manifestUrl)) {
          setMovieMeta((prev) => {
            if (prev?.sourceType === 'local' && prev.videoUrl && meta.sourceType === 'local' && !meta.videoUrl) {
              return prev;
            }
            return meta;
          });
        }
      }
      const myId = socket.id;
      const isRoomHost = data.hostSocketId
        ? (data.hostSocketId === myId || (currentUser?.id && data.hostUserId === currentUser.id))
        : (data.isHost || (currentUser?.id && data.hostUserId === currentUser.id));
      setIsHost(isRoomHost);
      syncEngineRef.current?.setIsHost(Boolean(isRoomHost));
    });

    socket.on('room:join_success', (data) => {
      const isRoomHost = Boolean(data.isHost || (currentUser?.id && data.roomState?.hostUserId === currentUser.id));
      setIsHost(isRoomHost);
      syncEngineRef.current?.setIsHost(isRoomHost);
      if (data.roomState?.screening !== undefined) {
        setScreeningSession(data.roomState.screening);
      }
      if (data.roomState?.movieVersion) {
        movieVersionRef.current = data.roomState.movieVersion;
        setMovieVersion(data.roomState.movieVersion);
        syncEngineRef.current?.setMovieVersion(data.roomState.movieVersion);
      }
      if (data.movieMeta) {
        let meta = data.movieMeta;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch {}
        }
        if (meta && (meta.sourceType || meta.videoUrl || meta.manifestUrl)) {
          setMovieMeta((prev) => {
            if (prev?.sourceType === 'local' && prev.videoUrl && meta.sourceType === 'local' && !meta.videoUrl) {
              return prev;
            }
            return meta;
          });
        }
      }
      if (data.roomState?.participants) setParticipants(data.roomState.participants);
    });

    socket.on('room:movie_changed', (data: { roomCode: string; movieMeta: RoomMovieMeta; movieVersion?: number; playerState?: AuthoritativePlayerState; changedBy?: { userId: string; username: string } }) => {
      toast.dismiss('change-movie');
      if (data.movieMeta) {
        let meta = data.movieMeta;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch {}
        }
        setMovieMeta(meta);
        localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(meta));
      }
      const newVersion = data.movieVersion || (movieVersionRef.current + 1);
      movieVersionRef.current = newVersion;
      setMovieVersion(newVersion);
      mediaGenerationRef.current += 1;

      // Safe Media Isolation: Reset playback and track presentation state immediately
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setSelectedSubtitleId('off');
      setAvailableAudioTracks([]);
      setSelectedAudioTrackId(null);
      setIsScrubbing(false);
      setScrubTime(null);
      isScrubbingRef.current = false;
      scrubTimeRef.current = null;

      syncEngineRef.current?.setMovieVersion(newVersion);
      syncEngineRef.current?.resetPlaybackState();

      const movieTitle = data.movieMeta?.movieName || 'New Movie';
      const actorName = data.changedBy?.username || 'Host';
      toast.success(`Movie changed to "${movieTitle}" by ${actorName}`, {
        icon: '🎬',
        duration: 4000,
      });
    });

    socket.on('room:set_movie_noop', (data: { message?: string }) => {
      toast.dismiss('change-movie');
      toast(data?.message || 'Selected movie is already active in this room.', { icon: 'ℹ️' });
    });

    socket.on('room:set_movie_error', (data: { message?: string }) => {
      toast.dismiss('change-movie');
      toast.error(data?.message || 'Failed to change movie.');
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      setChatMessages((prev) => [...prev, msg]);
      addFullscreenNotification('chat', msg.participantName, msg.message);
    });

    socket.on('room:reaction', (reaction: EmojiReaction) => {
      setReactions((prev) => [...prev, reaction]);
      addFullscreenNotification('reaction', reaction.senderName || 'Anonymous', reaction.emoji);
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 3000);
    });

    // Sub-Phase 4B: Instantiate Authoritative PlaybackSyncEngine
    const syncEngine = new PlaybackSyncEngine({
      socket,
      roomCode,
      isHost,
      videoElement: videoRef.current,
      onTelemetry: (data: SyncTelemetryData) => {
        setTelemetry(data);
      },
      onStateUpdate: (state: AuthoritativePlayerState) => {
        const target = playbackTargetRef.current;
        const video = videoRef.current;
        const beforePaused = target ? target.isPaused() : (video ? video.paused : undefined);
        const beforeTime = target ? target.getCurrentTime() : (video ? video.currentTime : undefined);

        setIsPlaying(state.isPlaying);
        setCurrentTime(state.position);
        if (typeof state.playbackRate === 'number' && state.playbackRate > 0) {
          setPlaybackRate(state.playbackRate);
        }
        if (state.isPlaying) {
          if (target && target.isPaused()) {
            target.play();
          } else if (video && video.paused) {
            video.play().catch(() => {});
          }
        } else {
          if (target && !target.isPaused()) {
            target.pause();
          } else if (video && !video.paused) {
            video.pause();
          }
        }

        console.log('[PLAYBACK]', {
          action: state.isPlaying ? 'play' : 'pause',
          host: isHost,
          beforePaused,
          afterPaused: target ? target.isPaused() : (video ? video.paused : undefined),
          beforeTime,
          afterTime: target ? target.getCurrentTime() : (video ? video.currentTime : state.position),
          serverIsPlaying: state.isPlaying,
          stateVersion: state.stateVersion,
        });
      },
    });

    syncEngineRef.current = syncEngine;
    if (playbackTargetRef.current) {
      syncEngine.setPlaybackTarget(playbackTargetRef.current);
    }
    (window as any).__syncEngine = syncEngine;

    // Resume timestamp if any
    const resumeTs = localStorage.getItem('resume-timestamp');
    if (resumeTs) {
      const ts = parseFloat(resumeTs);
      if (!isNaN(ts) && ts > 0) {
        setTimeout(() => {
          if (isHost) syncEngine.sendHostCommand('seek', ts);
        }, 800);
      }
      localStorage.removeItem('resume-timestamp');
    }

    socket.on('room:screening_state', (session: ScreeningSession | null) => {
      setScreeningSession(session);
      if (session && session.isActive && !session.isComplete) {
        const cur = session.items[session.currentIndex];
        if (cur) {
          if (nowPlayingTimerRef.current) clearTimeout(nowPlayingTimerRef.current);
          setNowPlayingOverlay({
            title: cur.title || cur.movieName || 'Pre-Show Item',
            index: session.currentIndex,
            total: session.items.length,
            isMainMovie: Boolean(cur.isMainMovie),
          });
          nowPlayingTimerRef.current = setTimeout(() => {
            setNowPlayingOverlay(null);
          }, 3500);
        }
      } else {
        setNowPlayingOverlay(null);
      }
    });

    socket.on('room:screening_complete', (session: ScreeningSession) => {
      setScreeningSession(session);
      setNowPlayingOverlay(null);
      toast.success('🎬 Screening Complete! Thank you for watching.', { icon: '🍿', duration: 5000 });
    });

    socket.on('room:screening_ended', () => {
      setScreeningSession(null);
      setNowPlayingOverlay(null);
      setShowScreeningQueue(false);
      toast('Screening ended by host.', { icon: 'ℹ️' });
    });

    socket.on('room:screening_error', (data: { message?: string }) => {
      toast.error(data?.message || 'Screening error occurred.');
    });

    socket.on('room:kicked', (data: { message?: string }) => {
      toast.error(data?.message || 'You were removed from the room by the host.');
      voiceEngineRef.current?.leaveVoice();
      syncEngine.cleanup();
      navigate('/');
    });

    return () => {
      syncEngine.cleanup();
      if (nowPlayingTimerRef.current) clearTimeout(nowPlayingTimerRef.current);
      socket.off('room:state');
      socket.off('room:join_success');
      socket.off('room:movie_changed');
      socket.off('room:set_movie_noop');
      socket.off('room:set_movie_error');
      socket.off('chat:message');
      socket.off('room:reaction');
      socket.off('room:screening_state');
      socket.off('room:screening_complete');
      socket.off('room:screening_ended');
      socket.off('room:screening_error');
      socket.off('room:kicked');
    };
  }, [roomCode, currentUser, isHost]);

  // Host selection handler for changing movie
  const handleSelectMovie = useCallback(
    (newMeta: RoomMovieMeta) => {
      if (!isHost) {
        toast.error('Only the host has authority to change the movie.');
        return;
      }
      setShowChangeMovieModal(false);

      const isSame =
        (newMeta.movieId && movieMeta?.movieId && newMeta.movieId === movieMeta.movieId) ||
        (newMeta.videoId && movieMeta?.videoId && newMeta.videoId === movieMeta.videoId) ||
        (newMeta.videoUrl && movieMeta?.videoUrl && newMeta.videoUrl === movieMeta.videoUrl);

      if (isSame) {
        toast('Selected movie is already active in this room.', { icon: 'ℹ️' });
        return;
      }

      toast.loading('Switching movie...', { id: 'change-movie' });
      socket.emit('room:set_movie', {
        roomCode,
        movieMeta: newMeta,
      });
    },
    [isHost, roomCode, movieMeta]
  );

  // Auto-start screening if created from Host Library page
  useEffect(() => {
    if (!roomCode || !isHost) return;
    const savedScreening = localStorage.getItem(`room_screening_${roomCode}`);
    if (savedScreening) {
      try {
        const parsed = JSON.parse(savedScreening);
        if (parsed?.items && Array.isArray(parsed.items) && parsed.items.length > 0) {
          socket.emit('room:start_screening', {
            roomCode,
            items: parsed.items,
            name: parsed.name,
          });
        }
      } catch (e) {
        console.error('[Room] Failed to parse saved screening:', e);
      } finally {
        localStorage.removeItem(`room_screening_${roomCode}`);
      }
    }
  }, [roomCode, isHost]);

  // Handle Video Natural Ended Event for Automatic Pre-Show Advancement
  const handleVideoEnded = useCallback(() => {
    if (!isHost) return;
    if (!screeningSession || !screeningSession.isActive || screeningSession.isComplete) return;

    const curItem = screeningSession.items[screeningSession.currentIndex];
    if (!curItem) return;

    const dur = playbackTargetRef.current?.getDuration() || videoRef.current?.duration || duration || 0;
    const pos = playbackTargetRef.current?.getCurrentTime() || videoRef.current?.currentTime || currentTime || 0;

    // Reject false ended events if not near the natural end of video
    if (!ScreeningController.isGenuineVideoEnd(pos, dur)) {
      console.warn('[Screening] Ended event ignored: video position is not at end', { pos, dur });
      return;
    }

    const sessionKey = `${screeningSession.id}_${screeningSession.currentIndex}`;
    const now = Date.now();
    if (lastScreeningAdvanceRef.current.sessionKey === sessionKey && now - lastScreeningAdvanceRef.current.time < 3000) {
      console.warn('[Screening] Duplicate advance ignored for session key:', sessionKey);
      return;
    }
    lastScreeningAdvanceRef.current = { sessionKey, time: now };

    console.log(`[Screening] Auto-advancing from item index ${screeningSession.currentIndex}`);
    socket.emit('room:screening_advance', {
      roomCode,
      screeningId: screeningSession.id,
      expectedIndex: screeningSession.currentIndex,
    });
  }, [isHost, screeningSession, roomCode, duration, currentTime]);

  // Host manual queue control handlers
  const handleScreeningNext = useCallback(() => {
    if (!isHost || !screeningSession || screeningSession.currentIndex >= screeningSession.items.length - 1) return;
    socket.emit('room:screening_advance', {
      roomCode,
      screeningId: screeningSession.id,
      expectedIndex: screeningSession.currentIndex,
    });
  }, [isHost, screeningSession, roomCode]);

  const handleScreeningPrev = useCallback(() => {
    if (!isHost || !screeningSession || screeningSession.currentIndex <= 0) return;
    socket.emit('room:screening_previous', {
      roomCode,
      screeningId: screeningSession.id,
    });
  }, [isHost, screeningSession, roomCode]);

  const handleScreeningJump = useCallback((index: number) => {
    if (!isHost || !screeningSession) return;
    socket.emit('room:screening_jump', {
      roomCode,
      screeningId: screeningSession.id,
      targetIndex: index,
    });
  }, [isHost, screeningSession, roomCode]);

  const handleScreeningReplay = useCallback(() => {
    if (!isHost || !screeningSession) return;
    socket.emit('room:screening_replay', {
      roomCode,
      screeningId: screeningSession.id,
    });
  }, [isHost, screeningSession, roomCode]);

  const handleScreeningEnd = useCallback(() => {
    if (!isHost || !screeningSession) return;
    if (window.confirm('End this screening for everyone? Normal playback mode will resume.')) {
      socket.emit('room:screening_end', {
        roomCode,
        screeningId: screeningSession.id,
      });
    }
  }, [isHost, screeningSession, roomCode]);

  // Expose global handles for testing and inspection
  useEffect(() => {
    (window as any).__setMovie = handleSelectMovie;
    (window as any).__mediaGeneration = mediaGenerationRef.current;
    (window as any).__movieVersion = movieVersion;
    (window as any).__setShowChangeMovieModal = setShowChangeMovieModal;
    (window as any).__screeningSession = screeningSession;
    (window as any).__handleVideoEnded = handleVideoEnded;
    (window as any).__handleScreeningNext = handleScreeningNext;
    (window as any).__handleScreeningPrev = handleScreeningPrev;
    (window as any).__handleScreeningJump = handleScreeningJump;
    (window as any).__handleScreeningReplay = handleScreeningReplay;
    (window as any).__handleScreeningEnd = handleScreeningEnd;
    (window as any).__setShowScreeningQueue = setShowScreeningQueue;
    return () => {
      delete (window as any).__setMovie;
      delete (window as any).__mediaGeneration;
      delete (window as any).__movieVersion;
      delete (window as any).__setShowChangeMovieModal;
      delete (window as any).__screeningSession;
      delete (window as any).__handleVideoEnded;
      delete (window as any).__handleScreeningNext;
      delete (window as any).__handleScreeningPrev;
      delete (window as any).__handleScreeningJump;
      delete (window as any).__handleScreeningReplay;
      delete (window as any).__handleScreeningEnd;
      delete (window as any).__setShowScreeningQueue;
    };
  }, [
    handleSelectMovie,
    movieVersion,
    screeningSession,
    handleVideoEnded,
    handleScreeningNext,
    handleScreeningPrev,
    handleScreeningJump,
    handleScreeningReplay,
    handleScreeningEnd,
  ]);

  const handleVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) {
      setDuration(el.duration || 0);
      syncEngineRef.current?.setVideoElement(el);
    }
  }, []);

  const handlePlaybackTarget = useCallback((target: SyncPlaybackTarget | null) => {
    playbackTargetRef.current = target;
    (window as any).__playbackTarget = target;
    syncEngineRef.current?.setPlaybackTarget(target);
    if (target) {
      const dur = target.getDuration();
      if (dur > 0) setDuration(dur);
    }
  }, []);

  const handleTogglePlay = () => {
    resetControlsTimer();
    if (!isHost) {
      toast.error('Only the host has playback authority');
      return;
    }
    const target = playbackTargetRef.current;
    const video = videoRef.current;
    const nextState = !isPlaying;
    const curTime = target ? target.getCurrentTime() : (video ? video.currentTime : currentTime);

    const beforePaused = target ? target.isPaused() : (video ? video.paused : undefined);
    const beforeTime = curTime;

    if (nextState) {
      if (target) {
        target.play();
      } else if (video) {
        video.play().catch((err) => console.warn('[PLAYBACK] Play failed:', err));
      }
    } else {
      if (target) {
        target.pause();
      } else if (video) {
        video.pause();
      }
    }

    const afterPaused = target ? target.isPaused() : (video ? video.paused : undefined);
    const afterTime = target ? target.getCurrentTime() : (video ? video.currentTime : curTime);

    console.log('[PLAYBACK]', {
      action: nextState ? 'play' : 'pause',
      host: isHost,
      beforePaused,
      afterPaused,
      beforeTime,
      afterTime,
      serverIsPlaying: isPlaying,
      stateVersion: syncEngineRef.current?.getCurrentStateVersion?.() ?? 'unknown',
    });

    setIsPlaying(nextState);
    setCurrentTime(curTime);
    lastPlayActionSentRef.current = { action: nextState ? 'play' : 'pause', time: Date.now() };

    syncEngineRef.current?.sendHostCommand(nextState ? 'play' : 'pause', curTime);
  };
  (window as any).__handleTogglePlay = handleTogglePlay;

  const handleToggleVoice = async () => {
    const engine = voiceEngineRef.current;
    if (!engine || !roomCode) return;

    if (voiceState === 'off' || voiceState === 'permission_denied' || voiceState === 'failed') {
      const ok = await engine.joinVoice(roomCode);
      if (!ok) {
        if (engine.getState() === 'permission_denied') {
          toast.error('Microphone permission was denied. Please allow microphone access.');
        } else {
          toast.error('Failed to start voice connection.');
        }
      } else {
        toast.success('Joined voice channel');
      }
    } else if (voiceState === 'connected') {
      const muted = engine.toggleMute();
      if (muted) {
        toast('Microphone muted', { icon: '🔇' });
      } else {
        toast.success('Microphone unmuted');
      }
    } else {
      engine.leaveVoice();
      toast('Left voice channel', { icon: '👋' });
    }
  };

  const executeHostSeek = useCallback((targetTime: number) => {
    if (!isHost) {
      toast.error('Only the host can seek');
      return;
    }

    const target = playbackTargetRef.current;
    const video = videoRef.current;
    const dur = target?.getDuration() || video?.duration || duration || 0;
    const clampedTarget = (dur > 0 && !isNaN(dur)) ? Math.max(0, Math.min(targetTime, dur)) : Math.max(0, targetTime);
    const prevTime = target ? target.getCurrentTime() : (video ? video.currentTime : currentTime);

    console.log('[SEEK]', {
      requestedTime: targetTime,
      clampedTarget,
      previousTime: prevTime,
      duration: dur,
      actualTimeAfterSet: clampedTarget,
      host: isHost,
      stateVersion: syncEngineRef.current?.getCurrentStateVersion?.() ?? 'unknown',
    });

    // 1. Directly update local playback target or HTMLVideoElement currentTime
    if (target) {
      target.seek(clampedTarget);
    } else if (video) {
      video.currentTime = clampedTarget;
    }

    // 2. Update local React currentTime state
    setCurrentTime(clampedTarget);

    // 3. Mark last seek emitted to prevent duplicate onSeek from VideoPlayer
    lastSeekSentRef.current = { target: clampedTarget, time: Date.now() };

    // 4. Emit authoritative seek to server
    syncEngineRef.current?.sendHostCommand('seek', clampedTarget);

    console.log('[SEEK] actualTimeAfterSet =', target?.getCurrentTime() || video?.currentTime);
  }, [isHost, duration, currentTime]);
  (window as any).__executeHostSeek = executeHostSeek;
  (window as any).__handleSeekCommit = executeHostSeek;

  const handlePlaybackRateChange = useCallback(
    (newRate: number) => {
      if (!isHost) {
        toast.error('Only the room host can change playback speed.');
        return;
      }
      if (!(ALLOWED_PLAYBACK_RATES as readonly number[]).includes(newRate)) {
        toast.error('Invalid playback speed.');
        return;
      }

      const target = playbackTargetRef.current;
      const video = videoRef.current;

      // 1. Immediately apply rate to playback target
      if (target?.setPlaybackRate) {
        target.setPlaybackRate(newRate);
      } else if (video) {
        video.playbackRate = newRate;
      }

      // 2. Update local state
      setPlaybackRate(newRate);

      // 3. Emit authoritative rate command via sync engine
      syncEngineRef.current?.setPlaybackRate(newRate);
    },
    [isHost]
  );
  (window as any).__handlePlaybackRateChange = handlePlaybackRateChange;

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!isHost) return;
    e.stopPropagation();
    isScrubbingRef.current = true;
    setIsScrubbing(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  const handleSeekChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isHost) {
      toast.error('Only the host can seek');
      return;
    }
    const val = parseFloat(e.target.value);
    if (isNaN(val)) return;

    if (isScrubbingRef.current) {
      scrubTimeRef.current = val;
      setScrubTime(val);
    } else {
      executeHostSeek(val);
    }
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!isHost) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    if (isScrubbingRef.current) {
      isScrubbingRef.current = false;
      setIsScrubbing(false);
      const finalTarget = scrubTimeRef.current !== null ? scrubTimeRef.current : parseFloat(e.currentTarget.value);
      scrubTimeRef.current = null;
      setScrubTime(null);
      if (!isNaN(finalTarget)) {
        executeHostSeek(finalTarget);
      }
    }
  };

  const handleSkip = (seconds: number) => {
    resetControlsTimer();
    if (!isHost) {
      toast.error('Only the host can skip');
      return;
    }
    const target = playbackTargetRef.current;
    const cur = target ? target.getCurrentTime() : (videoRef.current ? videoRef.current.currentTime : currentTime);
    executeHostSeek(cur + seconds);
  };

  const sendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim()) return;

    const msg: ChatMessage = {
      id: Math.random().toString(36).substring(2, 9),
      participantName: currentUser.username,
      message: messageInput.trim(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    socket.emit('chat:message', { roomCode, message: msg });
    setChatMessages((prev) => [...prev, msg]);
    addFullscreenNotification('chat', msg.participantName, msg.message);
    setMessageInput('');
  };

  const sendReaction = (emoji: string) => {
    const rxn: EmojiReaction = {
      id: Math.random().toString(36).substring(2, 9),
      emoji,
      senderName: currentUser.username,
      x: 30 + Math.random() * 40,
      y: 40 + Math.random() * 30,
    };
    socket.emit('room:reaction', { roomCode, reaction: rxn });
    setReactions((prev) => [...prev, rxn]);
    addFullscreenNotification('reaction', rxn.senderName || 'You', rxn.emoji);
    setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== rxn.id));
    }, 3000);
  };

  // User activity handlers for auto-hiding player controls
  const handleMouseMove = () => {
    resetControlsTimer();
  };

  const handleMouseEnter = () => {
    resetControlsTimer();
  };

  const handleMouseLeave = () => {
    if (isPlaying && !isScrubbing && !showSubtitleMenu && !showAudioMenu) {
      resetControlsTimer();
    }
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('#krewplay-controls-overlay') || target.closest('button') || target.closest('input') || target.closest('select')) {
      resetControlsTimer();
      return;
    }
    resetControlsTimer();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('#krewplay-controls-overlay')) {
      resetControlsTimer();
      return;
    }
    resetControlsTimer();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
      return;
    }

    resetControlsTimer();

    switch (e.key) {
      case ' ':
      case 'k':
      case 'K':
        e.preventDefault();
        handleTogglePlay();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        handleSkip(-10);
        break;
      case 'ArrowRight':
        e.preventDefault();
        handleSkip(10);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (videoRef.current) {
          videoRef.current.volume = Math.min(1, videoRef.current.volume + 0.1);
          if (videoRef.current.muted) {
            videoRef.current.muted = false;
            setIsMuted(false);
          }
        }
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (videoRef.current) {
          videoRef.current.volume = Math.max(0, videoRef.current.volume - 0.1);
        }
        break;
      case 'f':
      case 'F':
        e.preventDefault();
        toggleFullscreen();
        break;
      case 'm':
      case 'M':
        e.preventDefault();
        if (videoRef.current) {
          const nextMute = !isMuted;
          setIsMuted(nextMute);
          videoRef.current.muted = nextMute;
        }
        break;
      case 't':
      case 'T':
        e.preventDefault();
        setTheatreMode((prev) => !prev);
        break;
      case 'Escape':
        if (theatreMode && !isFullscreen) {
          e.preventDefault();
          setTheatreMode(false);
        }
        break;
    }
  };

  const formatTime = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const handleLeaveRoom = useCallback(() => {
    if (roomCode) {
      socket.emit('room:leave', { roomCode });
    }
    voiceEngineRef.current?.leaveVoice();
    syncEngineRef.current?.cleanup();
    navigate('/');
  }, [roomCode, navigate]);
  (window as any).__handleLeaveRoom = handleLeaveRoom;

  const handleKickParticipant = useCallback((targetId: string, targetSocketId?: string, name?: string) => {
    if (!isHost || !roomCode) {
      toast.error('Only the host has authority to remove participants.');
      return;
    }
    socket.emit('room:kick_participant', {
      roomCode,
      targetUserId: targetId,
      targetSocketId,
    });
    toast.success(`Removed ${name || 'participant'} from the room.`);
  }, [isHost, roomCode]);
  (window as any).__handleKickParticipant = handleKickParticipant;

  return (
    <div
      className={`relative min-h-screen ${
        theatreMode ? 'bg-[#050108]' : 'bg-burgundy-950'
      } text-lavender-50 flex flex-col overflow-x-hidden font-sans select-none transition-colors duration-500`}
    >
      {/* Cinema Lights Down Vignette Overlay */}
      {theatreMode && !isFullscreen && (
        <div className="fixed inset-0 cinema-vignette z-0 pointer-events-none transition-opacity duration-700" />
      )}

      {/* Decorative ambient background glows */}
      <div
        className={`pointer-events-none absolute -top-40 -left-40 h-[600px] w-[600px] rounded-full bg-maroon-900/15 blur-[120px] ambient-blur-1 z-0 transition-opacity duration-500 ${
          theatreMode ? 'opacity-30' : 'opacity-100'
        }`}
      />
      <div
        className={`pointer-events-none absolute top-1/2 -right-40 h-[600px] w-[600px] rounded-full bg-lavender-600/10 blur-[150px] ambient-blur-2 z-0 transition-opacity duration-500 ${
          theatreMode ? 'opacity-20' : 'opacity-100'
        }`}
      />

      <ThemeParticles theme={theme} />

      {/* Top Header Navigation (Switches to Minimal TheatreTopBar in Theatre Mode) */}
      {theatreMode && !isFullscreen ? (
        <div className="w-full pt-3 px-3 sm:px-6 z-20">
          <TheatreTopBar
            movieName={movieMeta?.movieName || 'Watch Room'}
            roomCode={roomCode || 'DEMO'}
            participantCount={participants.length || 1}
            isVisible={areControlsVisible}
            onExitTheatre={() => setTheatreMode(false)}
          />
        </div>
      ) : (
        <TopBar
          roomCode={roomCode || 'DEMO'}
          movieName={movieMeta?.movieName || 'Watch Room'}
          participantCount={participants.length || 1}
          isHost={isHost}
          isLocked={isLocked}
          onChangeMovie={isHost ? () => setShowChangeMovieModal(true) : undefined}
          onToggleLock={() => setIsLocked(!isLocked)}
          onToggleSyncHud={() => setShowSyncHud(!showSyncHud)}
          onLeaveRoom={handleLeaveRoom}
        />
      )}

      {/* Main Room Layout */}
      <div
        className={`flex-1 flex flex-col ${
          theatreMode ? 'items-center max-w-[1700px] px-2 sm:px-4' : 'lg:flex-row max-w-[1800px] p-4'
        } gap-4 w-full mx-auto z-10 transition-all duration-500`}
      >
        {/* Left: Theater Player Container */}
        <div className={`flex flex-col space-y-4 w-full ${theatreMode ? 'max-w-[1600px] mx-auto' : 'flex-1'}`}>
          {/* Local File Warning for Watchers */}
          {!isHost && movieMeta?.sourceType === 'local' && (
            <div className="bg-amber-950/30 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-300 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
              <span>
                Host is playing a local video on their machine. Local media files cannot be streamed remotely. Ask the host to upload the movie to KrewPlay to watch together.
              </span>
            </div>
          )}

          {/* Local File Notice for Host */}
          {isHost && movieMeta?.sourceType === 'local' && (
            <div className="bg-amber-950/30 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-300 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
              <span>
                Playing local file from your device. Remote watchers cannot stream local files; upload movie to KrewPlay to watch together.
              </span>
            </div>
          )}

          {/* Stream from My PC: Host notice about network reachability */}
          {isHost && movieMeta?.sourceType === 'lan' && (
            <div
              data-testid="lan-host-notice"
              data-connection-mode={pcConnectionMode}
              className="bg-burgundy-950/50 border border-lavender-500/25 rounded-2xl p-4 text-xs text-lavender-200 flex items-center gap-3"
            >
              <AlertTriangle className="w-5 h-5 shrink-0 text-lavender-300" />
              <span>
                {pcConnectionMode === 'remote'
                  ? 'Streaming directly from your PC over your private Tailscale network (Remote Network mode). Other participants must be signed in to the same Tailscale account, have Tailscale connected, and be able to reach your PC server (Remote sharing must be ACTIVE). If they cannot reach it, playback is limited to your device and watch-party sync is not available for them. Remote speed depends on your PC\'s internet upload speed.'
                  : 'Streaming directly from your PC over the local network (Local Network mode). Other participants must use the same Wi-Fi and must be able to reach your PC server. If they cannot reach it, playback is limited to your device and watch-party sync is not available for them.'}
              </span>
            </div>
          )}

          {/* Stream from My PC: Watcher reachability indicator */}
          {!isHost && movieMeta?.sourceType === 'lan' && lanReachable !== false && (
            <div
              data-testid="lan-watcher-notice"
              className={`rounded-2xl p-4 text-xs flex items-center gap-3 border ${
                lanReachable === true
                  ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
                  : 'bg-burgundy-950/50 border-lavender-500/25 text-lavender-200'
              }`}
            >
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>
                {lanReachable === true
                  ? pcConnectionMode === 'remote'
                    ? 'Connected to the host PC server over Tailscale. Playback and watch-party sync are active.'
                    : 'Connected to the host PC server on this network. Playback and watch-party sync are active.'
                  : pcConnectionMode === 'remote'
                    ? 'Checking whether the host PC server is reachable over Tailscale...'
                    : 'Checking whether the host PC server is reachable from this device...'}
              </span>
            </div>
          )}

          {/* Universal VideoPlayer Container with Dynamic Ambient Glow */}
          <div className="relative w-full flex items-center justify-center">
            {/* Cinematic Dynamic Ambient Lighting Halo */}
            {theatreMode && !isFullscreen && (
              <div
                id="krewplay-theatre-ambient-glow"
                className="pointer-events-none absolute -inset-4 sm:-inset-8 md:-inset-14 z-0 transition-all duration-500 ease-out"
                aria-hidden="true"
              >
                {/* Left/Right dynamic dual radial glow */}
                <div
                  className="w-full h-full rounded-[48px] opacity-75 blur-[55px] sm:blur-[90px] md:blur-[120px] transition-all duration-500 ease-linear"
                  style={{
                    background: `radial-gradient(ellipse at 35% 50%, ${ambientColors.primary} 0%, transparent 65%), radial-gradient(ellipse at 65% 50%, ${ambientColors.secondary} 0%, transparent 65%)`,
                  }}
                />
                {/* Accent depth halo */}
                <div
                  className="absolute inset-0 rounded-[64px] opacity-40 blur-[75px] sm:blur-[115px] transition-all duration-700 ease-linear"
                  style={{
                    background: `radial-gradient(ellipse at 50% 60%, ${ambientColors.accent} 0%, transparent 70%)`,
                  }}
                />
              </div>
            )}

            <div
              ref={playerContainerRef}
              id="krewplay-player-container"
              tabIndex={0}
              onMouseMove={handleMouseMove}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={handleMouseLeave}
              onClick={handleContainerClick}
              onTouchStart={handleTouchStart}
              onKeyDown={handleKeyDown}
              data-fullscreen={isFullscreen ? 'true' : undefined}
              data-theatre={theatreMode ? 'true' : undefined}
              style={
                isFullscreen
                  ? {
                      borderRadius: '0px',
                      backgroundColor: '#000000',
                      transition: 'none',
                    }
                  : theatreMode
                  ? {
                      borderRadius: '24px',
                      backgroundColor: '#000000',
                      boxShadow: '0 20px 70px -10px rgba(0, 0, 0, 0.95), 0 0 50px -10px rgba(13, 1, 7, 0.8)',
                    }
                  : undefined
              }
              className={`relative ${
                isFullscreen
                  ? 'krewplay-fullscreen w-full h-full aspect-auto !rounded-none !border-none !bg-black flex items-center justify-center'
                  : theatreMode
                  ? 'w-full aspect-video max-h-[78vh] md:max-h-[82vh] bg-black rounded-2xl sm:rounded-3xl border border-white/10 shadow-2xl transition-all duration-500 flex items-center justify-center'
                  : 'aspect-video bg-burgundy-950/80 rounded-3xl border border-burgundy-900/50 shadow-2xl transition-all duration-300'
              } overflow-hidden focus:outline-none z-10 ${
                isPlaying && !areControlsVisible ? 'cursor-none' : ''
              }`}
            >
            {/* Local File Notification Overlay for Watchers */}
            {!isHost && movieMeta?.sourceType === 'local' && (
              <div className="absolute inset-0 bg-burgundy-950/90 backdrop-blur-sm z-20 flex flex-col items-center justify-center p-6 text-center">
                <AlertTriangle className="w-12 h-12 text-amber-400 mb-3" />
                <h3 className="text-lg font-bold text-white mb-1">Host Is Playing a Local File</h3>
                <p className="text-sm text-lavender-300 max-w-md">
                  Local media files stay on the host's device and are not streamed over the network. Ask the host to upload the movie to KrewPlay so everyone can watch together.
                </p>
              </div>
            )}

            {/* Stream from My PC: Watcher cannot reach host PC server -> explain local-only playback */}
            {!isHost && movieMeta?.sourceType === 'lan' && lanReachable === false && (
              <div
                data-testid="lan-unreachable-overlay"
                className="absolute inset-0 bg-burgundy-950/95 backdrop-blur-sm z-40 flex flex-col items-center justify-center p-6 text-center"
              >
                <AlertTriangle className="w-12 h-12 text-amber-400 mb-3" />
                <h3 className="text-lg font-bold text-white mb-1">PC Server Not Reachable From This Device</h3>
                <p className="text-sm text-lavender-300 max-w-md">
                  {pcConnectionMode === 'remote'
                    ? 'This movie is on the host\'s computer. Your device cannot reach the host\'s PC server over the internet. For Remote Network mode, install Tailscale, sign in with the same account as the host, and keep Tailscale connected on both devices. Playback is limited to the host\'s device, and watch-party sync is not available for you.'
                    : 'This movie is on the host\'s computer. Your device cannot reach the host\'s PC server on this network. Playback is limited to the host\'s device, and watch-party sync is not available for you. Connect to the same Wi-Fi as the host, or ask the host to use the KrewPlay Library.'}
                </p>
              </div>
            )}

            <VideoPlayer
              key={`player-v${movieVersion}-${movieMeta?.movieId || movieMeta?.videoId || movieMeta?.videoUrl || 'default'}-${mediaGenerationRef.current}`}
              source={movieSource}
              selectedSubtitleId={selectedSubtitleId}
              selectedAudioTrackId={selectedAudioTrackId}
              selectedQuality={selectedQuality.resolution}
              streamMode={pcConnectionMode}
              streamQualityLabel={movieMeta?.format ? `Original (${movieMeta.format.toUpperCase()})` : 'Original'}
              onAvailableQualitiesLoaded={(quals) => {
                setAvailableRepresentations(quals.map((q) => q.resolution));
              }}
              onAbrResolutionChange={(res) => {
                setActiveAbrResolution(res);
              }}
              onAudioTracksLoaded={(tracks) => {
                setAvailableAudioTracks(tracks);
                if (tracks.length > 0 && !selectedAudioTrackId) {
                  const def = tracks.find((t) => t.default) || tracks[0];
                  setSelectedAudioTrackId(def.id);
                }
              }}
              onAudioTrackChange={(track) => {
                setSelectedAudioTrackId((prev) => (prev === track.id ? prev : track.id));
              }}
              onVideoRef={handleVideoRef}
              onPlaybackTarget={handlePlaybackTarget}
              onDurationChange={(d) => {
                if (d > 0) setDuration(d);
              }}
              onEnded={handleVideoEnded}
              onPlay={() => {
                if (!isHost) return;
                const last = lastPlayActionSentRef.current;
                if (last.action === 'play' && Date.now() - last.time < 1500) return;
                lastPlayActionSentRef.current = { action: 'play', time: Date.now() };
                syncEngineRef.current?.sendHostCommand('play');
              }}
              onPause={() => {
                if (!isHost) return;
                const last = lastPlayActionSentRef.current;
                if (last.action === 'pause' && Date.now() - last.time < 1500) return;
                lastPlayActionSentRef.current = { action: 'pause', time: Date.now() };
                syncEngineRef.current?.sendHostCommand('pause');
              }}
              onSeek={(time) => {
                if (!isHost) return;
                const lastSent = lastSeekSentRef.current;
                if (Date.now() - lastSent.time < 1500 && Math.abs(time - lastSent.target) < 0.5) {
                  return;
                }
                syncEngineRef.current?.sendHostCommand('seek', time);
              }}
              onTimeUpdate={(time) => {
                if (!isScrubbingRef.current) {
                  setCurrentTime(time);
                }
                const dur = playbackTargetRef.current?.getDuration() || videoRef.current?.duration;
                if (dur) {
                  setDuration(dur);
                }
              }}
            />

            {/* Cinematic Pre-Show "NOW PLAYING" / "FEATURE PRESENTATION" Overlay */}
            {nowPlayingOverlay && (
              <div
                id="screening-now-playing-overlay"
                className="absolute inset-0 z-25 flex flex-col items-center justify-center bg-black/80 backdrop-blur-md pointer-events-none transition-opacity duration-500"
              >
                <div className="flex flex-col items-center text-center px-8 py-6 rounded-3xl bg-burgundy-950/90 border border-pink-500/40 shadow-2xl max-w-lg mx-4">
                  <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-pink-500/20 border border-pink-500/40 text-pink-300 text-xs font-black uppercase tracking-widest mb-3">
                    <Film className="w-3.5 h-3.5" />
                    <span>{nowPlayingOverlay.isMainMovie ? 'FEATURE PRESENTATION' : 'NOW PLAYING'}</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-black text-white tracking-wide mb-2 line-clamp-2">
                    {nowPlayingOverlay.title}
                  </h2>
                  <div className="text-xs text-lavender-300 font-medium">
                    Part {nowPlayingOverlay.index + 1} of {nowPlayingOverlay.total} • Pre-Show Screening
                  </div>
                </div>
              </div>
            )}

            {/* Screening Complete Final Curtain Card */}
            {screeningSession?.isComplete && (
              <div
                id="screening-complete-overlay"
                className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/90 backdrop-blur-md p-6 text-center"
              >
                <div className="max-w-md w-full bg-burgundy-950/95 border border-pink-500/30 rounded-3xl p-8 shadow-2xl flex flex-col items-center text-center">
                  <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-pink-500/20 to-purple-600/20 border border-pink-500/40 flex items-center justify-center mb-4">
                    <Film className="w-8 h-8 text-pink-400" />
                  </div>
                  <h3 className="text-2xl font-black text-white mb-2 tracking-wide">🎬 SCREENING COMPLETE</h3>
                  <p className="text-sm text-lavender-300 mb-6">
                    Thank you for watching tonight's screening.
                  </p>
                  {isHost ? (
                    <div className="flex flex-col sm:flex-row gap-3 w-full">
                      <button
                        id="screening-replay-btn"
                        onClick={handleScreeningReplay}
                        className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white font-bold text-sm shadow-lg shadow-pink-900/40 transition-all cursor-pointer"
                      >
                        Replay Screening
                      </button>
                      <button
                        id="screening-exit-btn"
                        onClick={handleScreeningEnd}
                        className="flex-1 py-3 px-4 rounded-xl bg-burgundy-900/60 hover:bg-burgundy-800 border border-burgundy-700 text-lavender-200 font-bold text-sm transition-all cursor-pointer"
                      >
                        Exit Screening
                      </button>
                    </div>
                  ) : (
                    <div className="text-xs text-lavender-400 italic">
                      Waiting for host to choose next action...
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* In-Room Screening Queue Floating Drawer Panel */}
            {screeningSession && showScreeningQueue && (
              <div
                id="screening-queue-panel"
                className="absolute top-4 right-4 sm:top-6 sm:right-6 w-80 sm:w-96 max-h-[85%] bg-burgundy-950/95 border border-pink-500/40 rounded-3xl p-4 shadow-2xl backdrop-blur-xl z-28 flex flex-col gap-3 overflow-hidden text-left"
              >
                {/* Header */}
                <div className="flex items-center justify-between border-b border-burgundy-900/60 pb-3">
                  <div className="flex items-center gap-2">
                    <Film className="w-4 h-4 text-pink-400" />
                    <h4 className="text-sm font-black text-white tracking-wide">
                      🎬 TONIGHT'S SCREENING
                    </h4>
                  </div>
                  <button
                    id="screening-queue-close-btn"
                    onClick={() => setShowScreeningQueue(false)}
                    className="p-1 rounded-lg text-lavender-400 hover:text-white hover:bg-burgundy-900/60 transition-colors cursor-pointer text-xs"
                    title="Close Queue"
                  >
                    ✕
                  </button>
                </div>

                {/* Status Indicator */}
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="text-lavender-400">Progress</span>
                  <span className="font-bold text-pink-300">
                    Item {screeningSession.currentIndex + 1} of {screeningSession.items.length}
                  </span>
                </div>

                {/* Queue Items List */}
                <div className="flex-1 overflow-y-auto space-y-2 pr-1 max-h-64">
                  {screeningSession.items.map((item, idx) => {
                    const isCurrent = idx === screeningSession.currentIndex;
                    const isPast = idx < screeningSession.currentIndex;
                    return (
                      <div
                        key={item.id || idx}
                        id={`screening-queue-item-${idx}`}
                        onClick={() => isHost && handleScreeningJump(idx)}
                        className={`flex items-center justify-between p-2.5 rounded-2xl border text-xs transition-all ${
                          isCurrent
                            ? 'bg-pink-950/60 border-pink-500/60 text-white shadow-md shadow-pink-950/50'
                            : isPast
                            ? 'bg-burgundy-950/40 border-burgundy-900/40 text-lavender-400/70'
                            : 'bg-burgundy-900/30 border-burgundy-800/40 text-lavender-200 hover:bg-burgundy-900/60'
                        } ${isHost ? 'cursor-pointer hover:border-pink-500/40' : 'cursor-default'}`}
                        title={isHost ? `Click to jump to item ${idx + 1}` : undefined}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="font-bold text-[11px] shrink-0 w-4 text-center">
                            {isPast ? '✓' : isCurrent ? '▶' : '○'}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold truncate flex items-center gap-1.5">
                              <span className="truncate">{item.title}</span>
                              {item.isMainMovie && (
                                <span className="shrink-0 px-1.5 py-0.2 text-[9px] bg-amber-500/20 text-amber-300 rounded border border-amber-500/30 flex items-center gap-0.5">
                                  <Star className="w-2.5 h-2.5 fill-current" /> Main
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-lavender-400/60 flex items-center gap-2">
                              <span>{ScreeningController.formatTotalRuntime(item.duration || 0)}</span>
                              <span>•</span>
                              <span className="uppercase">{item.sourceType}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Host Controls in Drawer */}
                {isHost && (
                  <div className="pt-2 border-t border-burgundy-900/60 flex flex-col gap-2">
                    <div className="flex gap-2">
                      <button
                        id="screening-panel-prev-btn"
                        onClick={handleScreeningPrev}
                        disabled={screeningSession.currentIndex <= 0}
                        className="flex-1 py-2 px-2.5 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 border border-burgundy-800 text-xs font-bold text-lavender-200 transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <SkipBack className="w-3.5 h-3.5" /> Prev
                      </button>
                      <button
                        id="screening-panel-next-btn"
                        onClick={handleScreeningNext}
                        disabled={screeningSession.currentIndex >= screeningSession.items.length - 1}
                        className="flex-1 py-2 px-2.5 rounded-xl bg-pink-600/80 hover:bg-pink-500 text-xs font-bold text-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-1 cursor-pointer"
                      >
                        Next <SkipForward className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      id="screening-panel-end-btn"
                      onClick={handleScreeningEnd}
                      className="w-full py-1.5 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 text-[11px] font-bold text-rose-300 transition-colors cursor-pointer"
                    >
                      End Screening
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Floating Emoji Reactions Overlay (Confined inside player container) */}
            <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
              {reactions.map((r) => (
                <div
                  key={r.id}
                  className="absolute text-4xl animate-bounce transition-all duration-1000"
                  style={{ left: `${r.x}%`, top: `${r.y}%` }}
                >
                  <span>{r.emoji}</span>
                </div>
              ))}
            </div>

            {/* Dedicated Fullscreen & Theatre Mode Live Chat & Reaction Overlay */}
            {(isFullscreen || theatreMode) && (
              <div
                id={isFullscreen ? 'krewplay-fullscreen-overlay' : 'krewplay-theatre-overlay'}
                className="absolute top-4 right-4 sm:top-6 sm:right-6 flex flex-col gap-2 max-w-xs sm:max-w-sm pointer-events-none z-25"
                style={{
                  paddingTop: 'env(safe-area-inset-top, 0px)',
                  paddingRight: 'env(safe-area-inset-right, 0px)',
                }}
                aria-live="polite"
              >
                {fullscreenNotifications.map((notif) => (
                  <div
                    key={notif.id}
                    className="animate-slideInRight flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-black/80 backdrop-blur-xl border border-white/10 text-white shadow-2xl transition-all duration-300"
                  >
                    {notif.type === 'chat' ? (
                      <>
                        <MessageSquare className="w-4 h-4 text-pink-400 shrink-0" />
                        <div className="text-xs font-medium leading-tight overflow-hidden text-ellipsis whitespace-nowrap">
                          <span className="text-pink-300 font-bold">{notif.senderName}: </span>
                          <span className="text-white">{notif.content}</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <span className="text-xl shrink-0 leading-none">{notif.content}</span>
                        <div className="text-xs font-bold text-lavender-200 overflow-hidden text-ellipsis whitespace-nowrap">
                          {notif.senderName}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Custom Cinematic Overlay Controls */}
            <div
              id="krewplay-controls-overlay"
              style={{
                paddingBottom: 'calc(0.875rem + env(safe-area-inset-bottom, 0px))',
                paddingLeft: 'calc(1rem + env(safe-area-inset-left, 0px))',
                paddingRight: 'calc(1rem + env(safe-area-inset-right, 0px))',
              }}
              className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/85 to-transparent px-4 pt-10 pb-3.5 ${
                areControlsVisible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
              } transition-opacity duration-300 ease-out flex flex-col gap-2.5 z-20`}
            >
              {/* Integrated Bottom Seek Bar */}
              <div className="w-full relative flex items-center group/scrubber cursor-pointer">
                <input
                  id="krewplay-seek-slider"
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 100}
                  step={0.1}
                  value={isScrubbing && scrubTime !== null ? scrubTime : currentTime}
                  onPointerDown={handleSeekPointerDown}
                  onPointerUp={handleSeekPointerUp}
                  onPointerCancel={handleSeekPointerUp}
                  onChange={handleSeekChange}
                  disabled={!isHost || !duration || duration <= 0}
                  className="w-full h-1.5 hover:h-2 bg-burgundy-900/80 accent-maroon-500 rounded-lg cursor-pointer disabled:opacity-50 transition-all duration-150"
                  title={isHost ? 'Seek movie timeline' : 'Only host can seek'}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 sm:gap-3">
                  {/* Pre-Show Previous Button (Host only) */}
                  {screeningSession?.isActive && (
                    <button
                      id="screening-prev-btn"
                      onClick={handleScreeningPrev}
                      disabled={!isHost || screeningSession.currentIndex <= 0}
                      className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-pink-300 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Previous Screening Item (⏮ Host Only)"
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    id="play-pause-btn"
                    onClick={handleTogglePlay}
                    className="p-2.5 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white shadow-lg transition-transform hover:scale-105 cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                  </button>

                  <button
                    onClick={() => handleSkip(-10)}
                    disabled={!isHost}
                    className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-200 transition-colors cursor-pointer disabled:opacity-40"
                    title="Rewind 10s"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => handleSkip(10)}
                    disabled={!isHost}
                    className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-200 transition-colors cursor-pointer disabled:opacity-40"
                    title="Forward 10s"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>

                  {/* Pre-Show Next Button (Host only) */}
                  {screeningSession?.isActive && (
                    <button
                      id="screening-next-btn"
                      onClick={handleScreeningNext}
                      disabled={!isHost || screeningSession.currentIndex >= screeningSession.items.length - 1}
                      className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-pink-300 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Next Screening Item (⏭ Host Only)"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  )}

                  <div className="flex items-center gap-2 ml-1">
                    <button
                      onClick={() => {
                        const nextMute = !isMuted;
                        setIsMuted(nextMute);
                        if (videoRef.current) videoRef.current.muted = nextMute;
                      }}
                      className="text-lavender-300 hover:text-white cursor-pointer"
                    >
                      {isMuted ? <VolumeX className="w-5 h-5 text-rose-400" /> : <Volume2 className="w-5 h-5" />}
                    </button>
                    <span className="text-xs font-mono text-lavender-200">
                      {formatTime(isScrubbing && scrubTime !== null ? scrubTime : currentTime)} / {formatTime(duration)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {/* Phase 5D: Subtitle Track Selector (Local Presentation Preference) */}
                  {movieMeta?.sourceType !== 'youtube' && (
                    <div className="relative">
                      <button
                        id="subtitle-toggle-btn"
                      onClick={() => setShowSubtitleMenu((prev) => !prev)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        selectedSubtitleId !== 'off'
                          ? 'bg-maroon-700/70 border-maroon-500/80 text-white shadow-sm shadow-maroon-900/50'
                          : 'bg-burgundy-900/60 border-burgundy-800 text-lavender-300 hover:text-white hover:bg-burgundy-800'
                      }`}
                      title="Subtitles (CC)"
                    >
                      <Subtitles className="w-3.5 h-3.5" />
                      <span>
                        {selectedSubtitleId === 'off'
                          ? 'CC'
                          : movieSource.getSubtitles().find((s) => s.id === selectedSubtitleId)?.label || 'CC'}
                      </span>
                    </button>

                    {showSubtitleMenu && (
                      <div id="subtitle-menu-dropdown" className="absolute bottom-full right-0 mb-2 w-48 bg-burgundy-950/95 border border-burgundy-800 rounded-2xl p-1.5 shadow-2xl backdrop-blur-md z-30 flex flex-col gap-1">
                        <div className="px-3 py-1.5 text-[10px] font-bold text-lavender-400/60 uppercase tracking-wider border-b border-burgundy-900/40">
                          Subtitles (Local)
                        </div>
                        <button
                          id="subtitle-opt-off"
                          onClick={() => {
                            setSelectedSubtitleId('off');
                            setShowSubtitleMenu(false);
                          }}
                          className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                            selectedSubtitleId === 'off'
                              ? 'bg-maroon-700/50 text-white font-bold'
                              : 'text-lavender-300 hover:bg-burgundy-900/60 hover:text-white'
                          }`}
                        >
                          <span>Off</span>
                          {selectedSubtitleId === 'off' && <Check className="w-3.5 h-3.5 text-lavender-300" />}
                        </button>

                        {movieSource.getSubtitles().length > 0 ? (
                          movieSource.getSubtitles().map((sub) => (
                            <button
                              key={sub.id}
                              id={`subtitle-opt-${sub.language}`}
                              data-sub-id={sub.id}
                              data-sub-lang={sub.language}
                              onClick={() => {
                                setSelectedSubtitleId(sub.id);
                                setShowSubtitleMenu(false);
                              }}
                              className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                                selectedSubtitleId === sub.id
                                  ? 'bg-maroon-700/50 text-white font-bold'
                                  : 'text-lavender-300 hover:bg-burgundy-900/60 hover:text-white'
                              }`}
                            >
                              <span>{sub.label}</span>
                              {selectedSubtitleId === sub.id && <Check className="w-3.5 h-3.5 text-lavender-300" />}
                            </button>
                          ))
                        ) : (
                          <div className="px-3 py-1.5 text-[11px] text-lavender-400/50 italic">
                            No Subtitles Available
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                  {/* Phase 5E: Audio Track Selector (Local Presentation Preference) */}
                  {availableAudioTracks.length > 0 && (
                    <div className="relative">
                      <button
                        id="audio-track-selector-btn"
                        onClick={() => {
                          if (availableAudioTracks.length > 1) {
                            setShowAudioMenu((prev) => !prev);
                          }
                        }}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all ${
                          availableAudioTracks.length > 1
                            ? 'cursor-pointer bg-burgundy-900/60 border-burgundy-800 text-lavender-300 hover:text-white hover:bg-burgundy-800'
                            : 'cursor-default bg-burgundy-900/40 border-burgundy-800/60 text-lavender-300'
                        }`}
                        title={availableAudioTracks.length > 1 ? 'Audio Track (Local)' : `Audio Track: ${availableAudioTracks[0]?.label}`}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span id="current-audio-track-label">
                          {availableAudioTracks.find((a) => a.id === selectedAudioTrackId || a.language === selectedAudioTrackId)?.label ||
                           availableAudioTracks[0]?.label ||
                           'Audio'}
                        </span>
                      </button>

                      {showAudioMenu && availableAudioTracks.length > 1 && (
                        <div id="audio-menu-dropdown" className="absolute bottom-full right-0 mb-2 w-48 bg-burgundy-950/95 border border-burgundy-800 rounded-2xl p-1.5 shadow-2xl backdrop-blur-md z-30 flex flex-col gap-1">
                          <div className="px-3 py-1.5 text-[10px] font-bold text-lavender-400/60 uppercase tracking-wider border-b border-burgundy-900/40">
                            Audio Track (Local)
                          </div>
                          {availableAudioTracks.map((track) => {
                            const isSelected = selectedAudioTrackId === track.id || selectedAudioTrackId === track.language;
                            return (
                              <button
                                key={track.id}
                                id={`audio-opt-${track.language || track.id}`}
                                data-audio-id={track.id}
                                data-audio-lang={track.language}
                                onClick={() => {
                                  setSelectedAudioTrackId(track.id);
                                  setShowAudioMenu(false);
                                }}
                                className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                                  isSelected
                                    ? 'bg-maroon-700/50 text-white font-bold'
                                    : 'text-lavender-300 hover:bg-burgundy-900/60 hover:text-white'
                                }`}
                              >
                                <span>{track.label}</span>
                                {isSelected && <Check className="w-3.5 h-3.5 text-lavender-300" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Video Quality Selector (Local Presentation Preference) */}
                  {movieMeta?.sourceType !== 'youtube' && (
                    <QualityMenu
                      selectedQuality={selectedQuality.resolution}
                      onSelectQuality={(qualityStr) => {
                        const found = QUALITY_OPTIONS.find((q) => q.resolution === qualityStr) || {
                          resolution: qualityStr,
                          bitrate: qualityStr === 'original' ? 0 : 2500000,
                          label: qualityStr === 'original' ? 'Original Source' : qualityStr.toUpperCase(),
                        };
                        setSelectedQuality(found);
                        if (qualityStr !== 'auto') {
                          setActiveAbrResolution(null);
                        }
                      }}
                      availableRepresentations={availableRepresentations}
                      activeAbrResolution={activeAbrResolution}
                      isOriginalAvailable={
                        Boolean(
                          (movieSource?.getSourceType() === 'upload' &&
                            typeof (movieSource as any).isPlayableOriginal === 'function' &&
                            (movieSource as any).isPlayableOriginal()) ||
                            movieMeta?.isOriginalPlayable
                        )
                      }
                      isProcessingRenditions={
                        (movieSource?.getSourceType() === 'upload' &&
                          (movieSource as any).getProcessingStatus?.() === 'playable') ||
                        movieMeta?.processingStatus === 'playable'
                      }
                    />
                  )}

                  {/* Playback Speed Selector (Host-Authoritative) */}
                  <div className="relative">
                    <button
                      id="playback-speed-btn"
                      onClick={() => setShowSpeedMenu((prev) => !prev)}
                      aria-label="Playback speed"
                      aria-haspopup="true"
                      aria-expanded={showSpeedMenu}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer bg-burgundy-900/60 border-burgundy-800 text-lavender-300 hover:text-white hover:bg-burgundy-800"
                      title={`Playback speed (${playbackRate}x)`}
                    >
                      <Gauge className="w-3.5 h-3.5" />
                      <span id="current-playback-speed-label">{playbackRate}x</span>
                    </button>

                    {showSpeedMenu && (
                      <div
                        id="speed-menu-dropdown"
                        className="absolute bottom-full right-0 mb-2 w-44 bg-burgundy-950/95 border border-burgundy-800 rounded-2xl p-1.5 shadow-2xl backdrop-blur-md z-30 flex flex-col gap-1 max-h-60 overflow-y-auto"
                      >
                        <div className="px-3 py-1.5 text-[10px] font-bold text-lavender-400/60 uppercase tracking-wider border-b border-burgundy-900/40 flex items-center justify-between">
                          <span>Playback Speed</span>
                          {!isHost && <span className="text-[9px] text-pink-400/80 font-normal">Host Only</span>}
                        </div>
                        {ALLOWED_PLAYBACK_RATES.map((rate) => {
                          const isSelected = playbackRate === rate;
                          return (
                            <button
                              key={rate}
                              id={`speed-opt-${rate}`}
                              data-speed={rate}
                              disabled={!isHost}
                              onClick={() => {
                                handlePlaybackRateChange(rate);
                                setShowSpeedMenu(false);
                              }}
                              className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                                !isHost
                                  ? isSelected
                                    ? 'bg-maroon-700/50 text-white font-bold cursor-default'
                                    : 'text-lavender-400/40 cursor-not-allowed'
                                  : isSelected
                                  ? 'bg-maroon-700/50 text-white font-bold cursor-pointer'
                                  : 'text-lavender-300 hover:bg-burgundy-900/60 hover:text-white cursor-pointer'
                              }`}
                            >
                              <span>{rate}x</span>
                              {isSelected && <Check className="w-3.5 h-3.5 text-lavender-300" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Pre-Show Screening Queue Toggle Button */}
                  {screeningSession?.isActive && (
                    <button
                      id="screening-queue-toggle-btn"
                      onClick={() => setShowScreeningQueue((prev) => !prev)}
                      aria-label="Toggle Screening Queue"
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        showScreeningQueue
                          ? 'bg-pink-600/80 border-pink-400 text-white shadow-lg shadow-pink-900/50'
                          : 'bg-burgundy-900/60 border-pink-500/30 text-pink-300 hover:text-white hover:bg-burgundy-800'
                      }`}
                      title="Tonight's Screening Queue"
                    >
                      <Film className="w-3.5 h-3.5 text-pink-400" />
                      <span className="hidden sm:inline">Pre-Show</span>
                      <span className="text-[11px] bg-pink-950/80 px-1.5 py-0.5 rounded-md border border-pink-500/30">
                        {screeningSession.currentIndex + 1}/{screeningSession.items.length}
                      </span>
                    </button>
                  )}

                  {/* Theatre Mode Toggle */}
                  <button
                    id="krewplay-theatre-toggle"
                    onClick={() => setTheatreMode(!theatreMode)}
                    aria-label={theatreMode ? 'Exit theatre mode (T)' : 'Enter theatre mode (T)'}
                    aria-pressed={theatreMode}
                    className={`p-2 rounded-xl transition-all cursor-pointer ${
                      theatreMode
                        ? 'bg-maroon-700/60 text-pink-300 border border-pink-500/40 shadow-sm shadow-pink-950/60'
                        : 'bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-300 hover:text-white'
                    }`}
                    title={theatreMode ? 'Exit Theatre Mode (T)' : 'Theatre Mode (T)'}
                  >
                    <Tv className="w-4 h-4" />
                  </button>

                  {/* Fullscreen Toggle */}
                  <button
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-300 hover:text-white transition-colors cursor-pointer"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>

                  {/* Quality Selector */}
                  {movieMeta?.sourceType === 'youtube' ? (
                    <div
                      className="px-2.5 py-1 rounded-xl bg-burgundy-900/40 border border-burgundy-800/60 text-xs font-bold text-lavender-300/70"
                      title="YouTube manages streaming quality automatically"
                    >
                      Auto (YouTube)
                    </div>
                  ) : (
                    <select
                      value={selectedQuality.resolution}
                      onChange={(e) => {
                        const opt = QUALITY_OPTIONS.find((q) => q.resolution === e.target.value);
                        if (opt) setSelectedQuality(opt);
                      }}
                      className="px-2.5 py-1 rounded-xl bg-burgundy-900/60 border border-burgundy-800 text-xs font-bold text-lavender-200 focus:outline-none cursor-pointer"
                    >
                      {QUALITY_OPTIONS.map((q) => (
                        <option key={q.resolution} value={q.resolution} className="bg-burgundy-950 text-white">
                          {q.label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

          {/* Quick Reaction Bar & Status Pills */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-burgundy-950/60 border border-burgundy-900/50 rounded-2xl p-3">
            <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto">
              <span className="text-xs font-bold text-lavender-400/60 uppercase tracking-wider px-1">Reactions:</span>
              {QUICK_EMOJIS.map((emoji, idx) => (
                <button
                  key={idx}
                  onClick={() => sendReaction(emoji)}
                  className="p-1.5 rounded-xl bg-burgundy-900/30 hover:bg-maroon-900/40 border border-burgundy-800/40 text-lg hover:scale-125 transition-transform cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>

            {/* Phase 5A: Voice Media State Toggle Button */}
            <button
              onClick={handleToggleVoice}
              disabled={voiceState === 'requesting_permission'}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                voiceState === 'connected' && !isVoiceMuted
                  ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-400 shadow-sm shadow-emerald-950/50'
                  : voiceState === 'connected' && isVoiceMuted
                  ? 'bg-burgundy-900/50 border-burgundy-700/60 text-lavender-200'
                  : voiceState === 'requesting_permission'
                  ? 'bg-amber-950/40 border-amber-500/50 text-amber-300 animate-pulse cursor-wait'
                  : voiceState === 'permission_denied'
                  ? 'bg-rose-950/50 border-rose-500/50 text-rose-400'
                  : voiceState === 'connecting'
                  ? 'bg-blue-950/40 border-blue-500/50 text-blue-300 animate-pulse'
                  : voiceState === 'disconnected'
                  ? 'bg-amber-950/40 border-amber-500/50 text-amber-300'
                  : voiceState === 'failed'
                  ? 'bg-rose-950/50 border-rose-500/50 text-rose-400'
                  : 'bg-burgundy-950 border-burgundy-900/60 text-lavender-300 hover:bg-maroon-900/40'
              }`}
              title={
                voiceState === 'permission_denied'
                  ? 'Microphone blocked by browser'
                  : voiceState === 'connected'
                  ? (isVoiceMuted ? 'Click to unmute' : 'Click to mute')
                  : 'Click to join voice'
              }
            >
              {voiceState === 'connected' && !isVoiceMuted ? (
                <Mic className="w-4 h-4 text-emerald-400 animate-pulse" />
              ) : voiceState === 'connected' && isVoiceMuted ? (
                <MicOff className="w-4 h-4 text-rose-400" />
              ) : voiceState === 'requesting_permission' ? (
                <Mic className="w-4 h-4 text-amber-300 animate-spin" />
              ) : voiceState === 'permission_denied' ? (
                <MicOff className="w-4 h-4 text-rose-400" />
              ) : voiceState === 'connecting' ? (
                <Mic className="w-4 h-4 text-blue-300" />
              ) : voiceState === 'failed' ? (
                <AlertTriangle className="w-4 h-4 text-rose-400" />
              ) : (
                <MicOff className="w-4 h-4 text-lavender-400" />
              )}
              <span>
                {voiceState === 'connected' && !isVoiceMuted
                  ? 'Speaking'
                  : voiceState === 'connected' && isVoiceMuted
                  ? 'Muted'
                  : voiceState === 'requesting_permission'
                  ? 'Requesting Mic...'
                  : voiceState === 'permission_denied'
                  ? 'Mic Blocked'
                  : voiceState === 'connecting'
                  ? 'Connecting...'
                  : voiceState === 'disconnected'
                  ? 'Reconnecting...'
                  : voiceState === 'failed'
                  ? 'Voice Failed'
                  : 'Mic Off'}
              </span>
            </button>
          </div>
        </div>

        {/* Right Sidebar: Chat & Watchers (Shifts gracefully below player in Theatre Mode) */}
        <div
          className={`flex flex-col bg-burgundy-950/60 border border-burgundy-900/50 rounded-3xl overflow-hidden shadow-xl transition-all duration-500 ${
            theatreMode ? 'w-full max-w-5xl mx-auto h-[480px] mt-2' : 'w-full lg:w-96 h-[600px] lg:h-auto'
          }`}
        >
          {/* Sidebar Tabs Header */}
          <div className="flex border-b border-burgundy-900/40 bg-burgundy-950/80">
            <button
              onClick={() => setActiveTab('chat')}
              className={`flex-1 py-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                activeTab === 'chat'
                  ? 'text-lavender-50 border-b-2 border-maroon-600 bg-burgundy-900/30'
                  : 'text-lavender-400/60 hover:text-lavender-200'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Chat</span>
            </button>
            <button
              onClick={() => setActiveTab('watchers')}
              className={`flex-1 py-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                activeTab === 'watchers'
                  ? 'text-lavender-50 border-b-2 border-maroon-600 bg-burgundy-900/30'
                  : 'text-lavender-400/60 hover:text-lavender-200'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Watchers ({participants.length || 1})</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3">
            {activeTab === 'chat' ? (
              <div className="space-y-3">
                {chatMessages.length === 0 ? (
                  <p className="text-xs text-lavender-400/40 text-center py-12">
                    No messages yet. Say hello to your crew!
                  </p>
                ) : (
                  chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="p-3 rounded-2xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold text-rose-300">{msg.participantName}</span>
                        <span className="text-lavender-400/40">{msg.time}</span>
                      </div>
                      <p className="text-lavender-100">{msg.message}</p>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {participants.length === 0 ? (
                  <div className="flex items-center gap-3 p-3 rounded-2xl bg-burgundy-950/70 border border-burgundy-900/50">
                    <Avatar name={currentUser.username} isHost={isHost} size="sm" />
                    <div>
                      <p className="text-xs font-bold text-lavender-100">{currentUser.username}</p>
                      <span className="text-[10px] text-maroon-400 font-semibold">{isHost ? 'Host' : 'Viewer'}</span>
                    </div>
                  </div>
                ) : (
                  participants.map((p, idx) => (
                    <div
                      key={p.id || p.socketId || idx}
                      className="flex items-center justify-between p-3 rounded-2xl bg-burgundy-950/70 border border-burgundy-900/50"
                    >
                      <div className="flex items-center gap-3">
                        <Avatar name={p.username || p.name} isHost={p.isHost} size="sm" />
                        <div>
                          <p className="text-xs font-bold text-lavender-100">{p.username || p.name}</p>
                          <span className="text-[10px] text-maroon-400 font-semibold">
                            {p.isHost ? 'Host (Authority)' : 'Viewer'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-400" title="Connected" />
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Chat Quick Status Pills & Input */}
          {activeTab === 'chat' && (
            <div className="p-3 border-t border-burgundy-900/40 bg-burgundy-950/90 space-y-2">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {QUICK_MESSAGES.map((qm, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      const msg: ChatMessage = {
                        id: Math.random().toString(36).substring(2, 9),
                        participantName: currentUser.username,
                        message: qm,
                        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                      };
                      socket.emit('chat:message', { roomCode, message: msg });
                      setChatMessages((prev) => [...prev, msg]);
                      addFullscreenNotification('chat', msg.participantName, msg.message);
                    }}
                    className="px-2.5 py-1 rounded-xl bg-burgundy-900/40 hover:bg-burgundy-900/80 border border-burgundy-800/40 text-[10px] font-semibold text-lavender-200 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {qm}
                  </button>
                ))}
              </div>

              <form onSubmit={sendMessage} className="flex gap-2">
                <input
                  type="text"
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 px-3 py-2 rounded-xl bg-burgundy-950 border border-burgundy-900/60 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                />
                <button
                  type="submit"
                  className="p-2 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white shadow-md cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Sync Telemetry HUD (Toggleable Debug Drawer) */}
      {showSyncHud && (
        <div className="fixed bottom-4 left-4 z-50 bg-[#12010b]/95 border border-burgundy-900/80 rounded-2xl p-4 shadow-2xl backdrop-blur-md text-xs font-mono max-w-sm space-y-1.5 text-lavender-200">
          <div className="flex items-center justify-between border-b border-burgundy-900/50 pb-1.5">
            <span className="font-bold text-rose-300">Sync Telemetry HUD</span>
            <span className="text-[10px] text-lavender-400/50">v{telemetry.stateVersion}</span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div>RTT: <span className="text-white">{telemetry.rtt} ms</span></div>
            <div>Clock Offset: <span className="text-white">{telemetry.clockOffset} ms</span></div>
            <div>Drift: <span className="text-white">{telemetry.drift.toFixed(1)} ms</span></div>
            <div>Mode: <span className="text-maroon-400 uppercase font-bold">{telemetry.correctionMode}</span></div>
            <div>Rate: <span className="text-white">{telemetry.playbackRate.toFixed(2)}x</span></div>
            <div>Playhead: <span className="text-white">{telemetry.currentTime.toFixed(1)}s</span></div>
          </div>
        </div>
      )}
      {/* Host Change Movie Modal */}
      {showChangeMovieModal && (
        <ChangeMovieModal
          isOpen={showChangeMovieModal}
          onClose={() => setShowChangeMovieModal(false)}
          onSelectMovie={handleSelectMovie}
          currentMovieId={movieMeta?.movieId}
          currentMovieName={movieMeta?.movieName}
          roomCode={roomCode || ''}
        />
      )}
    </div>
  );
}
