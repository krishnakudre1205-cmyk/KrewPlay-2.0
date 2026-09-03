import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  History,
  Calendar,
  FileVideo,
  LogOut,
  Flame,
  Trash2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';

const AVATARS = [
  { emoji: '👩‍🦰', gradient: 'from-[#ec4899] to-[#f43f5e]', name: 'Red Hair Girl' },
  { emoji: '👩‍🦳', gradient: 'from-[#a855f7] to-[#ec4899]', name: 'Blonde Girl' },
  { emoji: '👩‍🦱', gradient: 'from-[#3b82f6] to-[#6366f1]', name: 'Curly Girl' },
  { emoji: '🧑‍🦰', gradient: 'from-[#f97316] to-[#ef4444]', name: 'Red Hair Boy' },
  { emoji: '🧑‍🦳', gradient: 'from-[#6366f1] to-[#8b5cf6]', name: 'Blonde Boy' },
  { emoji: '🧑‍🚀', gradient: 'from-[#8b5cf6] to-[#d946ef]', name: 'Astronaut' },
  { emoji: '🍿', gradient: 'from-[#ec4899] to-[#8b5cf6]', name: 'Cinema Popcorn' },
  { emoji: '🎬', gradient: 'from-[#f43f5e] to-[#fb923c]', name: 'Director Cut' },
];

export default function Account() {
  const navigate = useNavigate();
  const [user, setUser] = useState<{
    id: string;
    username: string;
    avatar?: { emoji: string; gradient: string };
  } | null>(null);

  const [history, setHistory] = useState<any[]>([]);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);

  useEffect(() => {
    const session = localStorage.getItem('user');
    if (!session) {
      navigate('/login');
      return;
    }
    try {
      const parsed = JSON.parse(session);
      setUser(parsed);
    } catch {
      navigate('/login');
    }

    const saved = localStorage.getItem('continueWatching');
    if (saved) {
      try {
        setHistory(JSON.parse(saved));
      } catch {
        setHistory([]);
      }
    }
  }, [navigate]);

  const handleSelectAvatar = (avatar: { emoji: string; gradient: string }) => {
    if (!user) return;
    const updated = { ...user, avatar };
    setUser(updated);
    localStorage.setItem('user', JSON.stringify(updated));
    setAvatarModalOpen(false);
    toast.success('Avatar updated!', { icon: '✨' });
  };

  const handleLogout = () => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    toast.success('Signed out successfully');
    navigate('/login');
  };

  const clearHistory = () => {
    localStorage.removeItem('continueWatching');
    setHistory([]);
    toast.success('Watch history cleared', { icon: '🗑️' });
  };

  if (!user) return null;

  return (
    <div className="flex-1 flex flex-col items-center px-6 py-12 relative z-10 max-w-4xl mx-auto w-full space-y-8">
      {/* Profile Header */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full border border-burgundy-900/40 bg-gradient-to-b from-burgundy-900/35 to-burgundy-950/60 p-8 rounded-3xl backdrop-blur-md shadow-2xl shadow-black/60 flex flex-col sm:flex-row items-center justify-between gap-6"
      >
        <div className="flex items-center gap-5">
          <button
            onClick={() => setAvatarModalOpen(true)}
            className={`w-16 h-16 rounded-2xl bg-gradient-to-br ${
              user.avatar?.gradient || 'from-maroon-700 to-burgundy-900'
            } flex items-center justify-center text-3xl shadow-lg border border-maroon-600/30 hover:scale-105 transition-transform cursor-pointer`}
            title="Change Avatar"
          >
            {user.avatar?.emoji || '🍿'}
          </button>
          <div>
            <h1 className="text-2xl font-extrabold text-lavender-50 tracking-tight">
              {user.username}
            </h1>
            <p className="text-xs text-lavender-300/50 mt-0.5">KrewPlay Cinema Member</p>
            <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-maroon-900/40 border border-maroon-700/30 text-rose-300 text-[11px] font-bold mt-2">
              <Flame className="w-3.5 h-3.5 text-rose-400 fill-current" />
              <span>Watch Sync Active</span>
            </div>
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="px-5 py-2.5 rounded-xl bg-burgundy-950/80 hover:bg-maroon-900/40 border border-burgundy-900/60 text-lavender-300 hover:text-white text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4 text-rose-400" />
          <span>Sign Out</span>
        </button>
      </motion.div>

      {/* Watch History */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="w-full border border-burgundy-900/40 bg-gradient-to-b from-burgundy-900/35 to-burgundy-950/60 p-8 rounded-3xl backdrop-blur-md shadow-2xl shadow-black/60 space-y-6"
      >
        <div className="flex items-center justify-between border-b border-burgundy-900/30 pb-4">
          <h2 className="text-lg font-bold text-lavender-100 flex items-center gap-2">
            <History className="w-5 h-5 text-maroon-400" />
            <span>Watch History</span>
          </h2>
          {history.length > 0 && (
            <button
              onClick={clearHistory}
              className="text-xs text-lavender-400/50 hover:text-rose-400 transition-colors flex items-center gap-1 cursor-pointer font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="py-10 text-center text-lavender-400/40">
            <FileVideo className="w-10 h-10 mx-auto mb-2 opacity-40 text-maroon-500" />
            <p className="text-sm font-medium">No watch history recorded yet.</p>
            <p className="text-xs mt-1">Start watching a movie in a watch party to record history.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {history.map((item, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between p-4 rounded-2xl bg-burgundy-950/60 border border-burgundy-900/50 hover:border-maroon-700/40 transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-burgundy-900/50 flex items-center justify-center text-maroon-400">
                    <FileVideo className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-lavender-100 truncate max-w-xs sm:max-w-md">
                      {item.movieTitle || item.title || 'Movie'}
                    </h3>
                    <p className="text-[10px] text-lavender-400/50 flex items-center gap-1 mt-0.5">
                      <Calendar className="w-3 h-3" />
                      <span>{new Date(item.timestamp || Date.now()).toLocaleDateString()}</span>
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-xs font-bold text-rose-300">
                    {item.progressPercentage || 0}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.div>

      {/* Avatar Modal */}
      {avatarModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="relative w-full max-w-md rounded-2xl bg-[#14000a]/95 border border-burgundy-900/60 p-6 shadow-2xl text-lavender-50">
            <h3 className="text-lg font-bold text-white mb-4">Choose Your Cinema Avatar</h3>
            <div className="grid grid-cols-4 gap-3 mb-6">
              {AVATARS.map((av, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSelectAvatar(av)}
                  className={`aspect-square rounded-2xl bg-gradient-to-br ${av.gradient} flex items-center justify-center text-2xl hover:scale-105 transition-transform cursor-pointer border border-white/10 shadow-md`}
                >
                  {av.emoji}
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setAvatarModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-burgundy-900/60 hover:bg-burgundy-800 text-xs font-bold text-lavender-200 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
