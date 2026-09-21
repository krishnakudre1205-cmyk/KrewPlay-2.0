import React, { useState } from 'react';
import { Film, Users, Minimize2, Copy, Check } from 'lucide-react';
import { toast } from 'react-hot-toast';

export interface TheatreTopBarProps {
  movieName: string;
  roomCode: string;
  participantCount: number;
  isVisible: boolean;
  onExitTheatre: () => void;
}

export const TheatreTopBar: React.FC<TheatreTopBarProps> = ({
  movieName,
  roomCode,
  participantCount,
  isVisible,
  onExitTheatre,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(roomCode);
      setCopied(true);
      toast.success('Room code copied!', { icon: '📋', duration: 2500 });
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      id="krewplay-theatre-topbar"
      aria-label="Theatre Mode Information Bar"
      className={`w-full max-w-6xl mx-auto flex items-center justify-between px-3.5 sm:px-5 py-2 sm:py-2.5 mb-2.5 rounded-2xl bg-black/60 backdrop-blur-xl border border-white/10 shadow-2xl transition-all duration-300 ease-out z-20 ${
        isVisible ? 'opacity-100 translate-y-0 pointer-events-auto' : 'opacity-0 -translate-y-2 pointer-events-none'
      }`}
    >
      {/* Left: Branding & Cinema Badge */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center gap-1.5 text-pink-400">
          <Film className="w-4 h-4 text-pink-500 animate-pulse" />
          <span className="font-extrabold tracking-wider bg-gradient-to-r from-pink-400 via-purple-300 to-indigo-300 bg-clip-text text-transparent text-xs sm:text-sm">
            KREWPLAY
          </span>
        </div>
        <span className="hidden xs:inline-block text-[10px] uppercase font-bold tracking-widest px-2 py-0.5 rounded-full bg-maroon-900/60 border border-pink-500/30 text-pink-300 shadow-sm shadow-pink-950/40">
          Cinema
        </span>
      </div>

      {/* Center: Movie Title */}
      <div className="flex-1 mx-3 sm:mx-6 flex items-center justify-center min-w-0">
        <span
          className="text-xs sm:text-sm font-semibold text-white truncate text-center tracking-wide"
          title={movieName}
        >
          {movieName || 'Watch Room'}
        </span>
      </div>

      {/* Right: Room Code, Watchers Count & Exit Theatre Button */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Clickable Room Code Badge */}
        <button
          onClick={handleCopyCode}
          className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-xl bg-burgundy-950/80 hover:bg-burgundy-900/90 border border-burgundy-800/60 text-[11px] font-mono font-bold text-lavender-200 transition-colors cursor-pointer"
          title="Click to copy room code"
          aria-label={`Room Code: ${roomCode}. Click to copy.`}
        >
          <span className="hidden sm:inline text-lavender-400/60 text-[10px]">ROOM:</span>
          <span className="text-pink-300">{roomCode}</span>
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-lavender-400/70" />}
        </button>

        {/* Watcher Count */}
        <div
          className="flex items-center gap-1.5 text-lavender-300 text-xs font-semibold px-2 py-1 rounded-xl bg-black/40 border border-white/5"
          title={`${participantCount} watching`}
        >
          <Users className="w-3.5 h-3.5 text-lavender-400" />
          <span>{participantCount}</span>
        </div>

        {/* Exit Theatre Button */}
        <button
          onClick={onExitTheatre}
          className="p-1.5 rounded-xl bg-burgundy-900/40 hover:bg-white/15 border border-white/5 text-lavender-300 hover:text-white transition-all cursor-pointer"
          title="Exit Theatre Mode (T or Esc)"
          aria-label="Exit Theatre Mode"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
