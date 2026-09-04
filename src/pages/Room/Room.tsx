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
} from 'lucide-react';
import { TopBar } from '../../components/room/TopBar';
import { ThemeParticles } from '../../components/room/ThemeParticles';
import { Avatar } from '../../components/room/Avatar';
import { socket } from '../../services/socket';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';
import { ChatMessage, EmojiReaction, SyncTelemetryData, AbrQuality, RoomMovieMeta, AuthoritativePlayerState, VoiceState, AudioTrack } from '../../types';
import { VideoPlayer } from '../../components/player/VideoPlayer';
import { PlaybackSyncEngine } from '../../sync/PlaybackSyncEngine';
import { WebRtcVoiceEngine } from '../../services/voice/WebRtcVoiceEngine';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { IMovieSource } from '../../streaming/sources/MovieSource';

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
  { resolution: '1080p', bitrate: 4500000, label: '1080p (FHD)' },
  { resolution: '720p', bitrate: 2500000, label: '720p (HD)' },
  { resolution: '480p', bitrate: 1200000, label: '480p (SD)' },
  { resolution: '360p', bitrate: 600000, label: '360p (LD)' },
];

export default function Room() {
  const { id: roomCode } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const syncEngineRef = useRef<PlaybackSyncEngine | null>(null);

  // User & Room State
  const [currentUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : { username: 'Guest' + Math.floor(Math.random() * 1000) };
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
  const [theatreMode, setTheatreMode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Fullscreen change listener
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      const target = document.documentElement;
      if (target && target.requestFullscreen) {
        target.requestFullscreen().catch(() => {});
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  }, []);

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

  // Universal MovieSource computation
  const movieSource: IMovieSource = useMemo(() => {
    if (movieMeta?.sourceType === 'upload') {
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || 'uploaded_movie',
        title: movieMeta.movieName || 'Uploaded Movie',
        sourceType: 'upload',
        sourceUrl: movieMeta.videoUrl || '',
        manifestUrl: movieMeta.manifestUrl,
        processingStatus: movieMeta.manifestUrl ? 'ready_adaptive' : 'ready_original_only',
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
    if (movieMeta?.sourceType === 'local' && movieMeta.videoUrl) {
      return MovieSourceFactory.createSource({
        id: movieMeta.movieId || 'local_movie',
        title: movieMeta.movieName || 'Local File',
        sourceType: 'local',
        sourceUrl: movieMeta.videoUrl,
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

  // Fetch updated subtitles and audio tracks from backend if uploaded movie
  useEffect(() => {
    if (movieMeta?.movieId && movieMeta.sourceType === 'upload' && (!movieMeta.subtitles || movieMeta.subtitles.length === 0 || !movieMeta.audioTracks || movieMeta.audioTracks.length === 0)) {
      apiClient.get(`/movies/${movieMeta.movieId}`)
        .then((res) => {
          if (res.data) {
            setMovieMeta((prev) =>
              prev
                ? {
                    ...prev,
                    subtitles: res.data.subtitles?.length ? res.data.subtitles : prev.subtitles,
                    audioTracks: res.data.audioTracks?.length ? res.data.audioTracks : prev.audioTracks,
                  }
                : prev
            );
          }
        })
        .catch(() => {});
    }
  }, [movieMeta?.movieId, movieMeta?.sourceType]);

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
    });

    socket.on('room:state', (data) => {
      setParticipants(data.participants || []);
      if (data.movieMeta) {
        let meta = data.movieMeta;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch {}
        }
        if (meta && (meta.sourceType || meta.videoUrl || meta.manifestUrl)) {
          setMovieMeta(meta);
        }
      }
      const myId = socket.id;
      const isRoomHost = data.hostSocketId ? data.hostSocketId === myId : data.isHost;
      setIsHost(isRoomHost);
    });

    socket.on('room:join_success', (data) => {
      setIsHost(data.isHost);
      if (data.movieMeta) {
        let meta = data.movieMeta;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch {}
        }
        if (meta && (meta.sourceType || meta.videoUrl || meta.manifestUrl)) {
          setMovieMeta(meta);
        }
      }
      if (data.roomState?.participants) setParticipants(data.roomState.participants);
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      setChatMessages((prev) => [...prev, msg]);
    });

    socket.on('room:reaction', (reaction: EmojiReaction) => {
      setReactions((prev) => [...prev, reaction]);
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
        setIsPlaying(state.isPlaying);
        setCurrentTime(state.position);
      },
    });

    syncEngineRef.current = syncEngine;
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

    return () => {
      syncEngine.cleanup();
      socket.off('room:state');
      socket.off('room:join_success');
      socket.off('chat:message');
      socket.off('room:reaction');
    };
  }, [roomCode, currentUser, isHost]);

  const handleVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el) {
      setDuration(el.duration || 0);
      syncEngineRef.current?.setVideoElement(el);
    }
  }, []);

  const handleTogglePlay = () => {
    if (!isHost) {
      toast.error('Only the host has playback authority');
      return;
    }
    const nextState = !isPlaying;
    syncEngineRef.current?.sendHostCommand(nextState ? 'play' : 'pause', currentTime);
  };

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

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!isHost) {
      toast.error('Only the host can seek');
      return;
    }
    const target = parseFloat(e.target.value);
    setCurrentTime(target);
    syncEngineRef.current?.sendHostCommand('seek', target);
  };

  const handleSkip = (seconds: number) => {
    if (!isHost) {
      toast.error('Only the host can seek');
      return;
    }
    const target = Math.max(0, Math.min(duration, currentTime + seconds));
    setCurrentTime(target);
    syncEngineRef.current?.sendHostCommand('seek', target);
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
    setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== rxn.id));
    }, 3000);
  };

  const formatTime = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  return (
    <div className="relative min-h-screen bg-burgundy-950 text-lavender-50 flex flex-col overflow-hidden font-sans select-none">
      {/* Decorative ambient background glows */}
      <div className="pointer-events-none absolute -top-40 -left-40 h-[600px] w-[600px] rounded-full bg-maroon-900/15 blur-[120px] ambient-blur-1 z-0" />
      <div className="pointer-events-none absolute top-1/2 -right-40 h-[600px] w-[600px] rounded-full bg-lavender-600/10 blur-[150px] ambient-blur-2 z-0" />

      <ThemeParticles theme={theme} />

      {/* Top Header Navigation */}
      <TopBar
        roomCode={roomCode || 'DEMO'}
        movieName={movieMeta?.movieName || 'Watch Room'}
        participantCount={participants.length || 1}
        isHost={isHost}
        isLocked={isLocked}
        onToggleLock={() => setIsLocked(!isLocked)}
        onToggleSyncHud={() => setShowSyncHud(!showSyncHud)}
        onLeaveRoom={() => {
          voiceEngineRef.current?.leaveVoice();
          navigate('/');
        }}
      />

      {/* Floating Emoji Reactions Overlay */}
      <div className="absolute inset-0 pointer-events-none z-30">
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

      {/* Main Room Layout */}
      <div className="flex-1 flex flex-col lg:flex-row p-4 gap-4 max-w-[1800px] w-full mx-auto z-10 overflow-hidden">
        {/* Left: Theater Player Container */}
        <div className="flex-1 flex flex-col space-y-4">
          {/* Local File Warning for Watchers */}
          {!isHost && movieMeta?.sourceType === 'local' && (
            <div className="bg-amber-950/30 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-300 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
              <span>
                Host is playing a local video on their machine. Local media files cannot be streamed remotely without a direct peer sharing channel.
              </span>
            </div>
          )}

          {/* Universal VideoPlayer Container */}
          <div
            className={`relative ${
              theatreMode ? 'aspect-[21/9]' : 'aspect-video'
            } bg-burgundy-950/80 rounded-3xl border border-burgundy-900/50 overflow-hidden shadow-2xl group transition-all duration-300`}
          >
            <VideoPlayer
              source={movieSource}
              selectedSubtitleId={selectedSubtitleId}
              selectedAudioTrackId={selectedAudioTrackId}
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
              onPlay={() => {
                if (isHost) syncEngineRef.current?.sendHostCommand('play');
              }}
              onPause={() => {
                if (isHost) syncEngineRef.current?.sendHostCommand('pause');
              }}
              onSeek={(time) => {
                if (isHost) syncEngineRef.current?.sendHostCommand('seek', time);
              }}
              onTimeUpdate={(time) => {
                setCurrentTime(time);
                if (videoRef.current && videoRef.current.duration) {
                  setDuration(videoRef.current.duration);
                }
              }}
            />

            {/* Custom Cinematic Overlay Controls */}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-burgundy-950 via-burgundy-950/80 to-transparent p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col gap-3 z-20">
              {/* Seek Bar */}
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={handleSeek}
                disabled={!isHost}
                className="w-full h-1.5 bg-burgundy-900 accent-maroon-500 rounded-lg cursor-pointer disabled:opacity-50"
              />

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <button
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
                      {formatTime(currentTime)} / {formatTime(duration)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {/* Phase 5D: Subtitle Track Selector (Local Presentation Preference) */}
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

                  {/* Theatre Mode Toggle */}
                  <button
                    onClick={() => setTheatreMode(!theatreMode)}
                    className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-300 hover:text-white transition-colors cursor-pointer"
                    title={theatreMode ? 'Normal View' : 'Theatre Mode'}
                  >
                    <Tv className="w-4 h-4" />
                  </button>

                  {/* Fullscreen Toggle */}
                  <button
                    onClick={toggleFullscreen}
                    className="p-2 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800 text-lavender-300 hover:text-white transition-colors cursor-pointer"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>

                  {/* Quality Selector */}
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

        {/* Right Sidebar: Chat & Watchers */}
        <div className="w-full lg:w-96 flex flex-col bg-burgundy-950/60 border border-burgundy-900/50 rounded-3xl h-[600px] lg:h-auto overflow-hidden shadow-xl">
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
                      key={idx}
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
                      <span className="w-2 h-2 rounded-full bg-emerald-400" title="Connected" />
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
    </div>
  );
}
