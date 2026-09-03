import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  MessageSquare,
  Users,
  Send,
  Activity,
  Mic,
  MicOff,
} from 'lucide-react';
import { TopBar } from '../../components/room/TopBar';
import { ThemeParticles } from '../../components/room/ThemeParticles';
import { Avatar } from '../../components/room/Avatar';
import { socket } from '../../services/socket';
import { toast } from 'react-hot-toast';
import { ChatMessage, EmojiReaction, SyncTelemetryData, AbrQuality } from '../../types';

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

  // User & Room State
  const [currentUser] = useState(() => {
    const saved = localStorage.getItem('user');
    return saved ? JSON.parse(saved) : { username: 'Guest' + Math.floor(Math.random() * 1000) };
  });

  const [isHost, setIsHost] = useState(true);
  const [participants, setParticipants] = useState<any[]>([]);
  const [theme, setTheme] = useState('default');
  const [isLocked, setIsLocked] = useState(false);

  // Playback State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [selectedQuality, setSelectedQuality] = useState<AbrQuality>(QUALITY_OPTIONS[0]);
  const [currentResolution] = useState('1080p');

  // Sidebar & Controls State
  const [activeTab, setActiveTab] = useState<'chat' | 'watchers'>('chat');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [reactions, setReactions] = useState<EmojiReaction[]>([]);
  const [showSyncHud, setShowSyncHud] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(true);

  // Sync Telemetry State
  const [telemetry] = useState<SyncTelemetryData>({
    rtt: 35,
    clockOffset: -2,
    drift: 12,
    correctionMode: 'none',
    playbackRate: 1.0,
    targetTime: 0,
    currentTime: 0,
  });

  useEffect(() => {
    if (!roomCode) return;

    // Join Socket Room using canonical Sub-Phase 4A event
    socket.emit('room:join', {
      roomCode,
      userId: currentUser.id || `user_${Math.random().toString(36).substring(2, 8)}`,
      username: currentUser.username,
      avatar: currentUser.avatar,
    });

    socket.on('room:join_success', (data: any) => {
      if (data.isHost !== undefined) setIsHost(data.isHost);
      if (data.roomState?.participants) setParticipants(data.roomState.participants);
    });

    socket.on('room:state', (state: any) => {
      if (state.participants) setParticipants(state.participants);
      if (state.hostUserId) setIsHost(state.hostUserId === (currentUser.id || state.hostUserId));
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
      socket.off('room:join_success');
      socket.off('room:state');
      socket.off('room:member_joined');
      socket.off('room:member_left');
      socket.off('room:error');
      socket.off('chat_message');
      socket.off('emoji_reaction');
    };
  }, [roomCode, currentUser]);

  // Video Player Event Handlers
  const togglePlay = () => {
    if (!isHost) {
      toast.error('Only the host can control playback', { icon: '🔒' });
      return;
    }
    const nextState = !isPlaying;
    setIsPlaying(nextState);
    if (videoRef.current) {
      if (nextState) videoRef.current.play();
      else videoRef.current.pause();
    }
    socket.emit('host_play_pause', { isPlaying: nextState, currentTime });
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const seekTime = parseFloat(e.target.value);
    setCurrentTime(seekTime);
    if (videoRef.current) videoRef.current.currentTime = seekTime;
    if (isHost) {
      socket.emit('host_seek', { currentTime: seekTime });
    }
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
    setTimeout(() => {
      setReactions((prev) => prev.filter((r) => r.id !== reaction.id));
    }, 3000);
  };

  const formatTime = (seconds: number) => {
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
        movieName="Synchronized ABR Stream"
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

      {/* Main Room Layout (Player + Sidebar) */}
      <div className="flex-1 flex flex-col lg:flex-row p-4 gap-4 max-w-[1800px] w-full mx-auto z-10 overflow-hidden">
        {/* Left: Theater Player Container */}
        <div className="flex-1 flex flex-col space-y-4">
          <div className="relative aspect-video bg-slate-900 rounded-3xl border border-slate-800 overflow-hidden shadow-2xl group">
            {/* HTML5 Video Element */}
            <video
              ref={videoRef}
              src="https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4"
              className="w-full h-full object-contain"
              onTimeUpdate={() => {
                if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
              }}
              onLoadedMetadata={() => {
                if (videoRef.current) setDuration(videoRef.current.duration);
              }}
            />

            {/* ABR Quality Badge */}
            <div className="absolute top-4 left-4 z-20 px-3 py-1 rounded-xl bg-black/70 backdrop-blur-md border border-white/10 text-xs font-bold text-indigo-400 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>{selectedQuality.resolution === 'auto' ? `Auto (${currentResolution})` : selectedQuality.label}</span>
            </div>

            {/* Custom Overlay Controls */}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950 via-slate-950/80 to-transparent p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex flex-col gap-3">
              {/* Seek Bar */}
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={handleSeek}
                className="w-full h-1.5 bg-slate-700 accent-indigo-500 rounded-lg cursor-pointer"
              />

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <button
                    onClick={togglePlay}
                    className="p-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg transition-transform hover:scale-105"
                  >
                    {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                  </button>

                  <div className="flex items-center gap-2">
                    <button onClick={() => setIsMuted(!isMuted)} className="text-slate-300 hover:text-white">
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

                  <button
                    onClick={() => {
                      if (videoRef.current) videoRef.current.requestFullscreen();
                    }}
                    className="text-slate-300 hover:text-white"
                  >
                    <Maximize className="w-5 h-5" />
                  </button>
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

            {/* Voice Mute Toggle */}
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
              className={`flex-1 py-3 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'chat' ? 'bg-slate-900 text-indigo-400 border-b-2 border-indigo-500' : 'text-slate-400'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Room Chat</span>
            </button>
            <button
              onClick={() => setActiveTab('watchers')}
              className={`flex-1 py-3 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                activeTab === 'watchers' ? 'bg-slate-900 text-indigo-400 border-b-2 border-indigo-500' : 'text-slate-400'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Watchers ({participants.length || 1})</span>
            </button>
          </div>

          {/* Tab Content */}
          <div className="flex-1 p-4 overflow-y-auto space-y-4">
            {activeTab === 'chat' ? (
              <div className="flex flex-col h-full justify-between space-y-4">
                <div className="space-y-3 overflow-y-auto flex-1 pr-1">
                  {chatMessages.length > 0 ? (
                    chatMessages.map((msg) => (
                      <div key={msg.id} className="space-y-1 bg-slate-950/60 p-3 rounded-2xl border border-slate-800/60">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-indigo-400">{msg.participantName}</span>
                          <span className="text-[10px] text-slate-500">{msg.time}</span>
                        </div>
                        <p className="text-sm text-slate-200">{msg.message}</p>
                      </div>
                    ))
                  ) : (
                    <div className="text-center py-12 text-slate-500 text-xs">No chat messages yet. Say hi!</div>
                  )}
                </div>

                <form onSubmit={handleSendMessage} className="flex gap-2 pt-2 border-t border-slate-800">
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    placeholder="Type a message..."
                    className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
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
                <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-950 border border-slate-800">
                  <div className="flex items-center gap-3">
                    <Avatar name={currentUser.username} isHost={isHost} size="sm" />
                    <div>
                      <p className="font-bold text-white text-sm">{currentUser.username}</p>
                      <p className="text-[10px] text-indigo-400 font-semibold">{isHost ? 'Host' : 'Watcher'}</p>
                    </div>
                  </div>
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sync Telemetry Developer HUD Overlay */}
      {showSyncHud && (
        <div className="fixed bottom-4 left-4 z-50 bg-slate-900/95 border border-indigo-500/40 rounded-2xl p-4 shadow-2xl backdrop-blur-md text-xs space-y-2 font-mono text-slate-300 w-72">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <span className="font-bold text-indigo-400 flex items-center gap-1.5">
              <Activity className="w-4 h-4" /> Sync Telemetry HUD
            </span>
            <button onClick={() => setShowSyncHud(false)} className="text-slate-500 hover:text-white">
              ✕
            </button>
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
        </div>
      )}
    </div>
  );
}
