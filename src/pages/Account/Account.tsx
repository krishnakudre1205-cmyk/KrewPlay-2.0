import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { User, History, LogOut, Shield, Trash2 } from 'lucide-react';
import { MainLayout } from '../../components/layout/MainLayout';
import { Avatar } from '../../components/room/Avatar';
import { toast } from 'react-hot-toast';

export default function Account() {
  const navigate = useNavigate();
  const [user, setUser] = useState<any>(null);
  const [watchHistory, setWatchHistory] = useState<any[]>([]);

  useEffect(() => {
    const session = localStorage.getItem('user');
    if (session) {
      try {
        setUser(JSON.parse(session));
      } catch {
        setUser(null);
      }
    }

    const history = localStorage.getItem('continueWatching');
    if (history) {
      try {
        setWatchHistory(JSON.parse(history));
      } catch {
        setWatchHistory([]);
      }
    }
  }, []);

  const handleSignOut = () => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    toast.success('Signed out successfully');
    navigate('/login');
  };

  const clearHistory = () => {
    localStorage.removeItem('continueWatching');
    setWatchHistory([]);
    toast.success('Watch history cleared');
  };

  if (!user) {
    return (
      <MainLayout>
        <div className="max-w-md mx-auto px-4 py-20 text-center space-y-4">
          <User className="w-12 h-12 text-slate-600 mx-auto" />
          <h1 className="text-2xl font-bold text-white">Not Signed In</h1>
          <p className="text-sm text-slate-400">Please sign in to view your profile & preferences</p>
          <button
            onClick={() => navigate('/login')}
            className="px-6 py-2.5 rounded-xl bg-indigo-600 text-white font-bold text-sm shadow-md"
          >
            Go to Login
          </button>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="max-w-4xl mx-auto px-4 py-10 space-y-8 select-none">
        {/* Profile Card Header */}
        <div className="rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-xl">
          <div className="flex items-center gap-4 text-center sm:text-left">
            <Avatar name={user.username} avatar={user.avatar} size="lg" />
            <div>
              <h1 className="text-2xl font-extrabold text-white">{user.username}</h1>
              <p className="text-sm text-slate-400">{user.email || 'KrewPlay Member'}</p>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 text-[10px] font-bold uppercase tracking-wider mt-2">
                <Shield className="w-3 h-3" />
                <span>Verified Account</span>
              </div>
            </div>
          </div>

          <button
            onClick={handleSignOut}
            className="px-5 py-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600 border border-rose-500/30 text-rose-300 hover:text-white font-bold text-xs transition-all flex items-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>

        {/* Watch History List */}
        <div className="rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 space-y-6 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <History className="w-5 h-5 text-indigo-400" />
              <span>Watch History</span>
            </h2>

            {watchHistory.length > 0 && (
              <button
                onClick={clearHistory}
                className="text-xs font-bold text-slate-400 hover:text-rose-400 transition-colors flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear History</span>
              </button>
            )}
          </div>

          {watchHistory.length > 0 ? (
            <div className="space-y-3">
              {watchHistory.map((item, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between p-4 rounded-2xl bg-slate-950 border border-slate-800"
                >
                  <div>
                    <h3 className="font-bold text-white text-sm">{item.title || 'Watch Room'}</h3>
                    <p className="text-xs text-slate-500">Room Code: {item.roomCode}</p>
                  </div>
                  <span className="text-xs text-indigo-400 font-semibold">{item.progress || 0}% Watched</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500 text-center py-4">No watch history recorded yet.</p>
          )}
        </div>
      </div>
    </MainLayout>
  );
}
