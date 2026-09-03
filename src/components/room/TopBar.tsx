import React, { useState } from 'react';
import { Copy, Check, Users, Lock, Unlock, Palette, LogOut, Activity } from 'lucide-react';
import { toast } from 'react-hot-toast';

interface TopBarProps {
  roomCode: string;
  movieName?: string;
  participantCount: number;
  isHost: boolean;
  isLocked?: boolean;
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
    <header className="sticky top-0 z-40 bg-slate-900/90 border-b border-slate-800/80 backdrop-blur-md px-4 py-3 select-none flex items-center justify-between shadow-lg">
      {/* Left: Movie Info & Room Code */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2 bg-slate-950/80 border border-slate-800 rounded-xl px-3 py-1.5">
          <span className="text-xs text-slate-400 font-medium uppercase tracking-wider">Room:</span>
          <span className="text-sm font-extrabold text-indigo-400 font-mono tracking-wider">{roomCode}</span>
          <button
            onClick={copyRoomCode}
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="Copy Room Code"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        {movieName && (
          <div className="hidden sm:flex items-center gap-2 text-sm font-semibold text-slate-200 truncate max-w-xs md:max-w-md">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
            <span className="truncate">{movieName}</span>
          </div>
        )}
      </div>

      {/* Right Controls & Quick Actions */}
      <div className="flex items-center gap-2">
        {/* Sync HUD Toggle */}
        {onToggleSyncHud && (
          <button
            onClick={onToggleSyncHud}
            className="p-2 rounded-xl bg-slate-800/70 hover:bg-slate-800 border border-slate-700/50 text-slate-300 hover:text-indigo-400 transition-all cursor-pointer"
            title="Toggle Sync Telemetry HUD"
          >
            <Activity className="w-4 h-4" />
          </button>
        )}

        {/* Theme Picker Trigger */}
        {onOpenThemes && (
          <button
            onClick={onOpenThemes}
            className="p-2 rounded-xl bg-slate-800/70 hover:bg-slate-800 border border-slate-700/50 text-slate-300 hover:text-indigo-400 transition-all cursor-pointer"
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
                : 'bg-slate-800/70 border-slate-700/50 text-slate-300 hover:text-white'
            }`}
            title={isLocked ? 'Room Locked' : 'Room Unlocked'}
          >
            {isLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
          </button>
        )}

        {/* Participant Count Indicator */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/70 border border-slate-700/50 text-slate-300 text-xs font-semibold">
          <Users className="w-3.5 h-3.5 text-indigo-400" />
          <span>{participantCount}</span>
        </div>

        {/* Leave Room Button */}
        <button
          onClick={onLeaveRoom}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 hover:text-rose-200 text-xs font-bold transition-all cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    </header>
  );
};
