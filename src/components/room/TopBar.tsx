import React, { useState } from 'react';
import { Copy, Check, Users, Lock, Unlock, Palette, LogOut, Activity, Film } from 'lucide-react';
import { toast } from 'react-hot-toast';

interface TopBarProps {
  roomCode: string;
  movieName?: string;
  participantCount: number;
  isHost: boolean;
  isLocked?: boolean;
  onChangeMovie?: () => void;
  onToggleLock?: () => void;
  onOpenThemes?: () => void;
  onToggleSyncHud?: () => void;
  onLeaveRoom: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  roomCode,
  movieName,
  participantCount,
  isHost,
  isLocked = false,
  onChangeMovie,
  onToggleLock,
  onOpenThemes,
  onToggleSyncHud,
  onLeaveRoom,
}) => {
  const [copied, setCopied] = useState(false);

  const copyRoomCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    toast.success('Room code copied to clipboard!', { icon: '📋' });
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <header className="sticky top-0 z-40 bg-burgundy-950/85 border-b border-burgundy-900/40 backdrop-blur-md px-4 py-3 select-none flex items-center justify-between shadow-lg">
      {/* Left: Movie Info & Room Code */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 bg-burgundy-950/80 border border-burgundy-900/60 rounded-xl px-3 py-1.5">
          <span className="text-xs text-lavender-400/60 font-medium uppercase tracking-wider">Room:</span>
          <span className="text-sm font-black text-lavender-200 font-mono tracking-wider">{roomCode}</span>
          <button
            onClick={copyRoomCode}
            className="p-1 rounded-md text-lavender-400 hover:text-white hover:bg-burgundy-900 transition-colors cursor-pointer"
            title="Copy Room Code"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        {movieName && (
          <div className="hidden sm:flex items-center gap-2 text-sm font-semibold text-lavender-200 truncate max-w-xs md:max-w-md">
            <span className="w-1.5 h-1.5 rounded-full bg-maroon-500 animate-pulse" />
            <span className="truncate">{movieName}</span>
          </div>
        )}

        {isHost && onChangeMovie && (
          <button
            id="change-movie-btn"
            data-testid="change-movie-btn"
            onClick={onChangeMovie}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-burgundy-900/70 hover:bg-maroon-700/80 border border-burgundy-700/60 hover:border-maroon-500/80 text-lavender-200 hover:text-white text-xs font-semibold shadow-sm transition-all cursor-pointer group"
            title="Change Movie (Host Only)"
          >
            <Film className="w-3.5 h-3.5 text-maroon-400 group-hover:text-maroon-300" />
            <span>Change Movie</span>
          </button>
        )}
      </div>

      {/* Right Controls & Quick Actions */}
      <div className="flex items-center gap-2">
        {/* Sync HUD Toggle */}
        {onToggleSyncHud && (
          <button
            onClick={onToggleSyncHud}
            className="p-2 rounded-xl bg-burgundy-900/30 hover:bg-burgundy-900/60 border border-burgundy-800/40 text-lavender-300 hover:text-white transition-all cursor-pointer"
            title="Toggle Sync Telemetry HUD"
          >
            <Activity className="w-4 h-4" />
          </button>
        )}

        {/* Theme Picker Trigger */}
        {onOpenThemes && (
          <button
            onClick={onOpenThemes}
            className="p-2 rounded-xl bg-burgundy-900/30 hover:bg-burgundy-900/60 border border-burgundy-800/40 text-lavender-300 hover:text-white transition-all cursor-pointer"
            title="Change Room Theme"
          >
            <Palette className="w-4 h-4" />
          </button>
        )}

        {/* Lock Room Toggle (Host Only) */}
        {isHost && onToggleLock && (
          <button
            onClick={onToggleLock}
            className={`p-2 rounded-xl border transition-all cursor-pointer ${
              isLocked
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/20'
                : 'bg-burgundy-900/30 border-burgundy-800/40 text-lavender-300 hover:text-white'
            }`}
            title={isLocked ? 'Room Locked' : 'Room Unlocked'}
          >
            {isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
          </button>
        )}

        {/* Participant Count Indicator */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-burgundy-900/30 border border-burgundy-800/40 text-lavender-200 text-xs font-semibold">
          <Users className="w-3.5 h-3.5 text-maroon-400" />
          <span>{participantCount}</span>
        </div>

        {/* Leave Room Button */}
        <button
          onClick={onLeaveRoom}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-red-950/20 hover:bg-red-950/40 border border-red-900/30 text-red-400 hover:text-red-300 text-xs font-bold transition-all cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    </header>
  );
};

export default TopBar;
