import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, Key } from 'lucide-react';
import { MainLayout } from '../../components/layout/MainLayout';
import { Avatar } from '../../components/room/Avatar';
import { toast } from 'react-hot-toast';

const AVATAR_OPTIONS = [
  { emoji: '🍿', gradient: 'from-indigo-600 to-violet-600' },
  { emoji: '🎬', gradient: 'from-rose-600 to-pink-600' },
  { emoji: '🚀', gradient: 'from-cyan-600 to-blue-600' },
  { emoji: '👾', gradient: 'from-purple-600 to-indigo-600' },
  { emoji: '🔥', gradient: 'from-amber-600 to-orange-600' },
  { emoji: '💎', gradient: 'from-emerald-600 to-teal-600' },
];

export default function Join() {
  const navigate = useNavigate();
  const [roomCode, setRoomCode] = useState('');
  const [username, setUsername] = useState(() => {
    const saved = localStorage.getItem('user');
    if (saved) {
      try {
        return JSON.parse(saved).username || '';
      } catch {
        return '';
      }
    }
    return '';
  });

  const [selectedAvatar, setSelectedAvatar] = useState(AVATAR_OPTIONS[0]);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = roomCode.trim().toUpperCase();
    if (!cleanCode) {
      toast.error('Please enter a valid room code');
      return;
    }
    if (!username.trim()) {
      toast.error('Please enter your display name');
      return;
    }

    // Save temporary session data
    const userSession = {
      username: username.trim(),
      avatar: selectedAvatar,
    };
    localStorage.setItem('user', JSON.stringify(userSession));

    toast.success(`Joining room ${cleanCode}...`, { icon: '🍿' });
    navigate(`/room/${cleanCode}`);
  };

  return (
    <MainLayout>
      <div className="max-w-md mx-auto px-4 py-16 space-y-8 select-none">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400 mx-auto">
            <Key className="w-6 h-6" />
          </div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Join Watch Room</h1>
          <p className="text-sm text-slate-400">Enter a 6-character room code to sync up with friends</p>
        </div>

        <form onSubmit={handleJoin} className="rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 space-y-6 shadow-2xl">
          {/* Room Code Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Room Code</label>
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="e.g. AB12CD"
              maxLength={6}
              className="w-full px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-center font-mono text-2xl font-extrabold tracking-widest focus:outline-none focus:border-indigo-500 uppercase"
              required
            />
          </div>

          {/* Username Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Your Display Name</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. MovieBuff99"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm font-medium focus:outline-none focus:border-indigo-500"
              required
            />
          </div>

          {/* Avatar Selector */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Select Avatar</label>
            <div className="flex items-center justify-between gap-2 bg-slate-950 p-3 rounded-2xl border border-slate-800">
              {AVATAR_OPTIONS.map((opt, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setSelectedAvatar(opt)}
                  className={`p-1.5 rounded-full transition-transform cursor-pointer ${
                    selectedAvatar.emoji === opt.emoji ? 'scale-125 ring-2 ring-indigo-500' : 'opacity-60 hover:opacity-100'
                  }`}
                >
                  <Avatar name="A" avatar={opt} size="sm" />
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-base shadow-lg shadow-indigo-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            <LogIn className="w-5 h-5" />
            <span>Join Room</span>
          </button>
        </form>
      </div>
    </MainLayout>
  );
}
