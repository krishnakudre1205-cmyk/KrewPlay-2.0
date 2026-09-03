import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  MessageSquare,
  Users,
  Send,
  Activity,
  Mic,
  MicOff,
  AlertTriangle,
  Play,
  Pause,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { TopBar } from '../../components/room/TopBar';
import { ThemeParticles } from '../../components/room/ThemeParticles';
import { Avatar } from '../../components/room/Avatar';
import { socket } from '../../services/socket';
import { toast } from 'react-hot-toast';
import { ChatMessage, EmojiReaction, SyncTelemetryData, AbrQuality, RoomMovieMeta } from '../../types';
import { VideoPlayer } from '../../components/player/VideoPlayer';
import { PlaybackSyncEngine } from '../../sync/PlaybackSyncEngine';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { IMovieSource } from '../../streaming/sources/MovieSource';

const QUICK_EMOJIS = ['👍', '😂', '🍿', '⏸️', '▶️', '❤️', '😱', '👏', '🎉', '🔥'];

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
  const [movieMeta, setMovieMeta] = useState<RoomMovieMeta | null>(null);
  const [theme, setTheme] = useState('default');
  const [isLocked, setIsLocked] = useState(false);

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
  const [isMicMuted, setIsMicMuted] = useState(true);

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
      });
    }
    if (movieMeta?.sourceType === 'url') {
      return MovieSourceFactory.createSource({
        id: 'url_movie',
        title: movieMeta.movieName || 'Remote Stream',
        sourceType: 'url',
        sourceUrl: movieMeta.videoUrl || '',
      });
    }
    // Default fallback sample stream
    return MovieSourceFactory.createSource({
      id: 'default_sample',
      title: 'Big Buck Bunny (Sample)',
      sourceType: 'url',
      sourceUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    });
  }, [movieMeta]);

  // Initialize Socket and Sync Engine
  useEffect(() => {
    if (!roomCode) return;

    // Join room
    socket.emit('room:join', {
      roomCode,
      userId: currentUser.id || `user_${Math.random().toString(36).substring(2, 8)}`,
      username: currentUser.username,
      avatar: currentUser.avatar,
    });

    // Create sync engine instance
    const engine = new PlaybackSyncEngine({
      socket,
      roomCode,
      isHost,
      videoElement: videoRef.current,
      onTelemetry: (t) => setTelemetry(t),
      onStateUpdate: (s) => {
        setIsPlaying(s.isPlaying);
      },
    });
    syncEngineRef.current = engine;

    socket.on('room:join_success', (data: any) => {
      if (data.isHost !== undefined) {
        setIsHost(data.isHost);
        engine.setIsHost(data.isHost);
      }
      if (data.roomState?.participants) setParticipants(data.roomState.participants);
      if (data.roomState?.movieMeta) setMovieMeta(data.roomState.movieMeta);
    });

    socket.on('room:state', (state: any) => {
      if (state.participants) setParticipants(state.participants);
      if (state.movieMeta) setMovieMeta(state.movieMeta);
      if (state.hostUserId) {
        const hostFlag = state.hostUserId === (currentUser.id || state.hostUserId);
        setIsHost(hostFlag);
        engine.setIsHost(hostFlag);
      }
    });

    socket.on('room:member_joined', (member: any) => {
      toast.success(`${member.name || 'Watcher'} joined room`, { icon: '👋' });
    });

    socket.on('room:member_left', (member: any) => {
      toast(`${member.name || 'Watcher'} left room`, { icon: '🚪' });
    });

    socket.on('room:error', (err: any) => {
      toast.error(err.message || 'Room error encountered');
    });

    socket.on('chat_message', (msg: ChatMessage) => {
      setChatMessages((prev) => [...prev, msg]);
    });

    socket.on('emoji_reaction', (reaction: EmojiReaction) => {
      setReactions((prev) => [...prev, reaction]);
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
      }, 3000);
    });

    return () => {
      socket.emit('room:leave', { roomCode });
      engine.cleanup();
      syncEngineRef.current = null;
      socket.off('room:join_success');
      socket.off('room:state');
      socket.off('room:member_joined');
      socket.off('room:member_left');
      socket.off('room:error');
      socket.off('chat_message');
      socket.off('emoji_reaction');
    };
  }, [roomCode, currentUser]);

  // Host playback controls
  const handleTogglePlay = () => {
    if (!isHost) {
      toast.error('Only the host has playback authority', { icon: '🔒' });
      return;
    }
    const nextState = !isPlaying;
    setIsPlaying(nextState);
    if (nextState) {
      syncEngineRef.current?.sendHostCommand('play');
    } else {
      syncEngineRef.current?.sendHostCommand('pause');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const seekTime = parseFloat(e.target.value);
    if (!isHost) {
      toast.error('Only the host has seek authority', { icon: '🔒' });
      return;
    }
    setCurrentTime(seekTime);
    syncEngineRef.current?.sendHostCommand('seek', seekTime);
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim()) return;

    const newMsg: ChatMessage = {
      id: Math.random().toString(),
      participantName: currentUser.username,
      message: messageInput.trim(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setChatMessages((prev) => [...prev, newMsg]);
    socket.emit('send_chat', { roomCode, message: messageInput.trim() });
    setMessageInput('');
  };

  const sendReaction = (emoji: string) => {
    const reaction: EmojiReaction = {
      id: Math.random().toString(),
      emoji,
      senderName: currentUser.username,
      x: Math.random() * 80 + 10,
      y: Math.random() * 60 + 20,
    };
    setReactions((prev) => [...prev, reaction]);
    socket.emit('send_reaction', { roomCode, emoji });
  };

  const formatTime = (seconds: number) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const cycleTheme = () => {
    const themes = ['default', 'cyberpunk', 'midnight', 'neon', 'sunset'];
    const currentIndex = themes.indexOf(theme);
    const nextTheme = themes[(currentIndex + 1) % themes.length];
    setTheme(nextTheme);
    toast.success(`Theme set to: ${nextTheme}`, { icon: '🎨' });
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col relative overflow-hidden select-none">
      <ThemeParticles theme={theme} />

      {/* Top Header Navigation */}
      <TopBar
        roomCode={roomCode || 'DEMO'}
        movieName={movieMeta?.movieName || 'Watch Room'}
        participantCount={participants.length || 1}
        isHost={isHost}
        isLocked={isLocked}
        onToggleLock={() => setIsLocked(!isLocked)}
        onOpenThemes={cycleTheme}
        onToggleSyncHud={() => setShowSyncHud(!showSyncHud)}
        onLeaveRoom={() => navigate('/')}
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
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-300 flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400" />
              <span>
                Host is playing a local video on their machine. Local media files cannot be streamed remotely without a direct peer sharing channel.
              </span>
            </div>
          )}

          {/* Universal VideoPlayer Integration */}
          <div className="relative aspect-video bg-slate-900 rounded-3xl border border-slate-800 overflow-hidden shadow-2xl group">
            <VideoPlayer
              source={movieSource}
              onVideoRef={(el) => {
                videoRef.current = el;
                if (el) {
                  setDuration(el.duration || 0);
                  syncEngineRef.current?.setVideoElement(el);
                }
              }}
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

            {/* Custom Overlay Controls */}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950 via-slate-950/80 to-transparent p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col gap-3 z-20">
              {/* Seek Bar */}
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={handleSeek}
                disabled={!isHost}
                className="w-full h-1.5 bg-slate-700 accent-indigo-500 rounded-lg cursor-pointer disabled:opacity-50"
              />

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <button
                    onClick={handleTogglePlay}
                    className="p-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg transition-transform hover:scale-105 cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const nextMute = !isMuted;
                        setIsMuted(nextMute);
                        if (videoRef.current) videoRef.current.muted = nextMute;
                      }}
                      className="text-slate-300 hover:text-white cursor-pointer"
                    >
                      {isMuted ? <VolumeX className="w-5 h-5 text-rose-400" /> : <Volume2 className="w-5 h-5" />}
                    </button>
                    <span className="text-xs font-mono text-slate-300">
                      {formatTime(currentTime)} / {formatTime(duration)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {/* Quality Selector */}
                  <select
                    value={selectedQuality.resolution}
                    onChange={(e) => {
                      const opt = QUALITY_OPTIONS.find((q) => q.resolution === e.target.value);
                      if (opt) setSelectedQuality(opt);
                    }}
                    className="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-indigo-400 focus:outline-none cursor-pointer"
                  >
                    {QUALITY_OPTIONS.map((q) => (
                      <option key={q.resolution} value={q.resolution}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Reaction Bar */}
          <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-2xl p-3">
            <div className="flex items-center gap-2 overflow-x-auto">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider px-2">Reactions:</span>
              {QUICK_EMOJIS.map((emoji, idx) => (
                <button
                  key={idx}
                  onClick={() => sendReaction(emoji)}
                  className="p-2 rounded-xl bg-slate-950 hover:bg-indigo-600/20 border border-slate-800 text-lg hover:scale-125 transition-transform cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>

            {/* Voice Mute Toggle Placeholder */}
            <button
              onClick={() => setIsMicMuted(!isMicMuted)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                isMicMuted
                  ? 'bg-slate-950 border-slate-800 text-slate-400'
                  : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
              }`}
            >
              {isMicMuted ? <MicOff className="w-4 h-4 text-rose-400" /> : <Mic className="w-4 h-4 text-emerald-400" />}
              <span>{isMicMuted ? 'Muted' : 'Speaking'}</span>
            </button>
          </div>
        </div>

        {/* Right Sidebar: Chat & Watchers */}
        <div className="w-full lg:w-96 flex flex-col bg-slate-900 border border-slate-800 rounded-3xl h-[600px] lg:h-auto overflow-hidden shadow-xl">
          {/* Sidebar Tabs Header */}
          <div className="flex border-b border-slate-800 bg-slate-950/50">
            <button
              onClick={() => setActiveTab('chat')}
              className={`flex-1 py-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                activeTab === 'chat' ? 'text-indigo-400 border-b-2 border-indigo-500 bg-slate-900/50' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Chat</span>
            </button>
            <button
              onClick={() => setActiveTab('watchers')}
              className={`flex-1 py-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                activeTab === 'watchers'
                  ? 'text-indigo-400 border-b-2 border-indigo-500 bg-slate-900/50'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Watchers ({participants.length})</span>
            </button>
          </div>

          {/* Sidebar Tab Content */}
          <div className="flex-1 p-4 overflow-y-auto space-y-3">
            {activeTab === 'chat' ? (
              <div className="flex flex-col h-full justify-between">
                <div className="space-y-3 overflow-y-auto max-h-[440px]">
                  {chatMessages.length === 0 ? (
                    <div className="text-center text-slate-500 text-xs py-8">No messages yet. Say hello! 👋</div>
                  ) : (
                    chatMessages.map((msg) => (
                      <div key={msg.id} className="space-y-1">
                        <div className="flex items-baseline justify-between text-[10px]">
                          <span className="font-bold text-indigo-400">{msg.participantName}</span>
                          <span className="text-slate-500">{msg.time}</span>
                        </div>
                        <div className="bg-slate-950/70 border border-slate-800/80 rounded-xl p-2.5 text-xs text-slate-200">
                          {msg.message}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSendMessage} className="flex gap-2 pt-3 border-t border-slate-800">
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    placeholder="Send a message..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    className="p-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white shadow-md cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </div>
            ) : (
              <div className="space-y-3">
                {participants.map((p) => (
                  <div key={p.id} className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800">
                    <div className="flex items-center gap-3">
                      <Avatar name={p.name} isHost={p.isHost} size="sm" />
                      <div>
                        <p className="font-bold text-white text-sm">{p.name}</p>
                        <p className="text-[10px] text-indigo-400 font-semibold">{p.isHost ? 'Host (Playback Authority)' : 'Watcher'}</p>
                      </div>
                    </div>
                    <span className={`w-2 h-2 rounded-full ${p.connected ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Authoritative Sync Telemetry Developer HUD Overlay */}
      {showSyncHud && (
        <div className="fixed bottom-4 left-4 z-50 bg-slate-900/95 border border-indigo-500/40 rounded-2xl p-4 shadow-2xl backdrop-blur-md text-xs space-y-2 font-mono text-slate-300 w-72">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="font-bold text-indigo-400 flex items-center gap-1.5">
              <Activity className="w-4 h-4" /> Sync Telemetry HUD
            </span>
            <button onClick={() => setShowSyncHud(false)} className="text-slate-500 hover:text-white cursor-pointer">
              ✕
            </button>
          </div>
          <div className="flex justify-between">
            <span>State Version:</span> <strong className="text-white">v{telemetry.stateVersion || 1}</strong>
          </div>
          <div className="flex justify-between">
            <span>RTT:</span> <strong className="text-white">{telemetry.rtt} ms</strong>
          </div>
          <div className="flex justify-between">
            <span>Clock Offset:</span> <strong className="text-white">{telemetry.clockOffset} ms</strong>
          </div>
          <div className="flex justify-between">
            <span>Playhead Drift:</span> <strong className="text-white">{telemetry.drift} ms</strong>
          </div>
          <div className="flex justify-between">
            <span>Correction Mode:</span> <strong className="text-emerald-400">{telemetry.correctionMode}</strong>
          </div>
          <div className="flex justify-between">
            <span>Playback Speed:</span> <strong className="text-cyan-400">{telemetry.playbackRate}x</strong>
          </div>
          <div className="flex justify-between">
            <span>Target vs Local:</span> <strong className="text-slate-400">{telemetry.targetTime}s / {telemetry.currentTime}s</strong>
          </div>
        </div>
      )}
    </div>
  );
}
