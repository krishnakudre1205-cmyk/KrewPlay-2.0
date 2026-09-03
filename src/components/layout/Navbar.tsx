import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LogOut, Film, PlusCircle, LogIn } from 'lucide-react';
import { Avatar } from '../room/Avatar';

export const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<{ username: string; avatar?: any } | null>(null);

  useEffect(() => {
    const checkUser = () => {
      const session = localStorage.getItem('user');
      if (session) {
        try {
          setUser(JSON.parse(session));
        } catch {
          setUser(null);
        }
      } else {
        setUser(null);
      }
    };
    checkUser();
    window.addEventListener('storage', checkUser);
    return () => window.removeEventListener('storage', checkUser);
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('user');
    localStorage.removeItem('token');
    setUser(null);
    navigate('/');
  };

  return (
    <nav className="sticky top-0 z-50 bg-slate-950/85 border-b border-slate-900 backdrop-blur-md select-none">
      <div className="max-w-7xl mx-auto flex items-center justify-between px-4 py-3 md:px-8">
        {/* Brand Logo */}
        <Link to="/" className="group flex items-center gap-2">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-violet-600 to-cyan-500 flex items-center justify-center text-white shadow-lg shadow-indigo-500/20 group-hover:scale-105 transition-transform duration-300">
            <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
              <path d="M8 5v14l11-7z" />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="text-xl font-extrabold tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-400 bg-clip-text text-transparent">
              Krew<span className="text-indigo-400">Play</span>
            </span>
            <span className="text-[10px] text-indigo-400 font-bold uppercase tracking-widest -mt-1">
              2.0 ABR
            </span>
          </div>
        </Link>

        {/* Center Nav Links */}
        <div className="hidden md:flex items-center gap-6 text-sm font-semibold">
          <Link to="/" className="text-slate-300 hover:text-white transition-colors">
            Home
          </Link>
          <Link to="/host" className="text-slate-300 hover:text-white transition-colors flex items-center gap-1.5">
            <Film className="w-4 h-4 text-indigo-400" />
            <span>My Library</span>
          </Link>
          <Link to="/join" className="text-slate-300 hover:text-white transition-colors flex items-center gap-1.5">
            <PlusCircle className="w-4 h-4 text-cyan-400" />
            <span>Join Room</span>
          </Link>
        </div>

        {/* Right Actions / Profile */}
        <div className="flex items-center gap-3">
          {user ? (
            <div className="flex items-center gap-3">
              <Link
                to="/account"
                className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition-all text-sm font-semibold text-slate-200 hover:text-white"
              >
                <Avatar name={user.username} avatar={user.avatar} size="sm" />
                <span className="hidden sm:inline">{user.username}</span>
              </Link>
              <button
                onClick={handleLogout}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-400 transition-all cursor-pointer"
                title="Sign Out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign In</span>
            </Link>
          )}
        </div>
      </div>
    </nav>
  );
};
