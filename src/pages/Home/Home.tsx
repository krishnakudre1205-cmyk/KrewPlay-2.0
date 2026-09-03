import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Play, Film, Users, Zap, Shield, Sparkles, PlusCircle, ArrowRight, RotateCcw, X, Plus } from 'lucide-react';
import { MainLayout } from '../../components/layout/MainLayout';
import { AddMovieModal } from '../../components/movie/AddMovieModal';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';

export default function Home() {
  const navigate = useNavigate();
  const [continueWatching, setContinueWatching] = useState<any[]>([]);
  const [movies, setMovies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const moviesRes = await apiClient.get('/movies');
        setMovies(moviesRes.data || []);
      } catch {
        // Fallback demo movies if server is initializing
        setMovies([]);
      } finally {
        setLoading(false);
      }
    };
    fetchData();

    // Load continue watching from localStorage
    const saved = localStorage.getItem('continueWatching');
    if (saved) {
      try {
        setContinueWatching(JSON.parse(saved));
      } catch {
        setContinueWatching([]);
      }
    }
  }, []);

  const handleCreateRoom = async (movie?: any) => {
    const userSession = localStorage.getItem('user');
    if (!userSession) {
      toast.error('Please sign in to host a watch room');
      navigate('/login');
      return;
    }

    const user = JSON.parse(userSession);
    try {
      const res = await apiClient.post('/rooms', {
        hostName: user.username,
        userId: user.id,
        movieId: movie?.id,
        movieName: movie?.title,
      });

      const room = res.data;
      toast.success(`Room created! Code: ${room.code}`, { icon: '🎬' });
      navigate(`/room/${room.code}`);
    } catch (err: any) {
      // Direct offline room fallback for dev testing
      const code = Math.random().toString(36).substring(2, 8).toUpperCase();
      toast.success(`Room created (Dev)! Code: ${code}`, { icon: '🎬' });
      navigate(`/room/${code}`);
    }
  };

  const removeContinueItem = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const updated = continueWatching.filter((item) => item.id !== id);
    setContinueWatching(updated);
    localStorage.setItem('continueWatching', JSON.stringify(updated));
    toast.success('Removed from Continue Watching');
  };

  return (
    <MainLayout>
      <div className="max-w-7xl mx-auto px-4 py-8 md:px-8 space-y-12 select-none">
        {/* Hero Section */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-950/60 via-slate-900 to-slate-950 border border-slate-800 p-8 md:p-14 shadow-2xl">
          <div className="absolute -right-20 -top-20 w-96 h-96 rounded-full bg-indigo-600/20 blur-3xl pointer-events-none" />
          <div className="absolute -left-20 -bottom-20 w-96 h-96 rounded-full bg-cyan-600/20 blur-3xl pointer-events-none" />

          <div className="relative z-10 max-w-2xl space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 text-xs font-bold uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" />
              <span>True Adaptive Bitrate Platform</span>
            </div>

            <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight text-white leading-tight">
              Watch Together in <span className="bg-gradient-to-r from-indigo-400 via-cyan-400 to-emerald-400 bg-clip-text text-transparent">Perfect Sync</span>
            </h1>

            <p className="text-slate-300 text-base md:text-lg leading-relaxed">
              Experience seamless movie streaming with your friends. Frame-accurate server time clock synchronization, zero buffering adaptive resolution, and live voice & chat.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-base shadow-lg shadow-indigo-600/30 hover:scale-[1.02] active:scale-100 transition-all cursor-pointer"
              >
                <Plus className="w-5 h-5" />
                <span>+ Add Movie</span>
              </button>

              <button
                onClick={() => handleCreateRoom()}
                className="flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white font-bold text-base hover:scale-[1.02] active:scale-100 transition-all cursor-pointer"
              >
                <Play className="w-5 h-5 fill-current text-indigo-400" />
                <span>Host Watch Room</span>
              </button>

              <Link
                to="/join"
                className="flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 hover:text-white font-bold text-base hover:scale-[1.02] active:scale-100 transition-all"
              >
                <PlusCircle className="w-5 h-5 text-cyan-400" />
                <span>Join with Code</span>
              </Link>
            </div>
          </div>
        </section>

        <AddMovieModal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} />

        {/* Continue Watching Section */}
        {continueWatching.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-indigo-400" />
                <span>Continue Watching</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {continueWatching.map((item) => (
                <div
                  key={item.id}
                  onClick={() => navigate(`/room/${item.roomCode || 'demo'}`)}
                  className="group relative rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden hover:border-indigo-500/50 transition-all cursor-pointer"
                >
                  <div className="aspect-video bg-slate-950 relative flex items-center justify-center">
                    {item.posterUrl ? (
                      <img src={item.posterUrl} alt={item.title} className="w-full h-full object-cover" />
                    ) : (
                      <Film className="w-10 h-10 text-slate-700" />
                    )}
                    <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <Play className="w-10 h-10 text-white fill-current" />
                    </div>
                    <button
                      onClick={(e) => removeContinueItem(e, item.id)}
                      className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-slate-300 hover:text-white hover:bg-black/90 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-4 space-y-2">
                    <h3 className="font-bold text-white text-sm truncate">{item.title}</h3>
                    <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-indigo-500 h-full rounded-full"
                        style={{ width: `${item.progress || 35}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Feature Highlights Grid */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-12 h-12 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              <Zap className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">True ABR Multi-Bitrate</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Seamlessly switches between 360p, 480p, 720p, and 1080p renditions based on real-time bandwidth measurements.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <Users className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">Authoritative Sync Engine</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Calculates server clock drift continuously. Sub-second compensation with progressive playback speed adjustments.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 space-y-3">
            <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Shield className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">₹0 Cost Infrastructure</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Powered by local open-source FFmpeg, libSQL/SQLite database layers, and free-tier object storage solutions.
            </p>
          </div>
        </section>

        {/* Movie Library / Explore Section */}
        <section className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-white">Featured Movies</h2>
              <p className="text-sm text-slate-400">Select a movie to start a synchronized watch party</p>
            </div>

            <Link
              to="/host"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              <span>Manage Library</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 animate-pulse">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="aspect-[2/3] bg-slate-900 rounded-2xl border border-slate-800" />
              ))}
            </div>
          ) : movies.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {movies.map((movie) => (
                <div
                  key={movie.id}
                  onClick={() => handleCreateRoom(movie)}
                  className="group relative rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden hover:border-indigo-500/50 hover:shadow-xl hover:shadow-indigo-500/10 transition-all cursor-pointer"
                >
                  <div className="aspect-[2/3] bg-slate-950 relative flex items-center justify-center">
                    {movie.posterUrl ? (
                      <img src={movie.posterUrl} alt={movie.title} className="w-full h-full object-cover" />
                    ) : (
                      <Film className="w-12 h-12 text-slate-700" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-4">
                      <button className="w-full py-2 rounded-xl bg-indigo-600 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-md">
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Watch Room</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-3">
                    <h3 className="font-bold text-white text-sm truncate">{movie.title}</h3>
                    <p className="text-xs text-slate-500 truncate">{movie.description || '1080p ABR Ready'}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-12 text-center rounded-3xl bg-slate-900/40 border border-slate-800 space-y-4">
              <Film className="w-12 h-12 text-slate-600 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-white">No Movies Uploaded Yet</h3>
                <p className="text-sm text-slate-400">Upload your first movie to your personal library to get started.</p>
              </div>
              <Link
                to="/host"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-md transition-all"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Upload Movie to Library</span>
              </Link>
            </div>
          )}
        </section>
      </div>
    </MainLayout>
  );
}
