import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileVideo,
  Play,
  Copy,
  Check,
  User,
  Sparkles,
  Search,
  UploadCloud,
  ChevronRight,
  HardDrive,
  Loader2,
  Trash2,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ProcessingStatusBadge } from '../../components/movie/ProcessingStatusBadge';
import { DeleteMovieModal } from '../../components/movie/DeleteMovieModal';
import { CreatePreShowModal } from '../../components/screening/CreatePreShowModal';
import { ScreeningItem } from '../../types';
import { ScreeningController } from '../../screening/ScreeningController';
import { apiClient } from '../../services/api';
import { DEFAULT_MAX_UPLOAD_SIZE_BYTES } from '../../config/api';
import { parseYouTubeUrl } from '../../streaming/youtube/youtubeUrl';
import { PcStreamPanel, PcStreamSelection } from '../../components/movie/PcStreamPanel';

export default function Host() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [roomCreated, setRoomCreated] = useState(false);
  const [copied, setCopied] = useState(false);

  // Tabs: library, upload, url, local, pc
  const [streamMode, setStreamMode] = useState<'library' | 'upload' | 'url' | 'local' | 'pc'>('library');

  // Library State
  const [library, setLibrary] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'size'>('date');
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [currentUser, setCurrentUser] = useState<any | null>(null);
  const [movieToDelete, setMovieToDelete] = useState<any | null>(null);
  const [isDeletingMovie, setIsDeletingMovie] = useState(false);
  const [showPreShowModal, setShowPreShowModal] = useState(false);

  // Upload State
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [subtitleFiles, setSubtitleFiles] = useState<File[]>([]);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [maxUploadBytes, setMaxUploadBytes] = useState<number>(DEFAULT_MAX_UPLOAD_SIZE_BYTES);
  const [maxUploadLabel, setMaxUploadLabel] = useState<string>('10 GB');

  // URL State
  const [videoUrl, setVideoUrl] = useState('');
  const [urlTitle, setUrlTitle] = useState('');

  // Local File State
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localSubtitleFile, setLocalSubtitleFile] = useState<File | null>(null);

  useEffect(() => {
    const session = localStorage.getItem('user');
    if (session) {
      try {
        const user = JSON.parse(session);
        setName(user.username || '');
        setCurrentUser(user);
      } catch {
        setName('');
        setCurrentUser(null);
      }
    }
    fetchLibrary();

    // Fetch dynamic backend upload size configuration
    apiClient
      .get('/movies/upload-config')
      .then((res) => {
        if (res.data?.maxUploadSizeBytes) {
          setMaxUploadBytes(res.data.maxUploadSizeBytes);
        }
        if (res.data?.formattedLimit) {
          setMaxUploadLabel(res.data.formattedLimit);
        }
      })
      .catch(() => {
        // Fallback gracefully to default
      });
  }, []);

  const fetchLibrary = async () => {
    setLoadingLibrary(true);
    try {
      const res = await apiClient.get('/movies');
      setLibrary(res.data || []);
    } catch {
      setLibrary([]);
    } finally {
      setLoadingLibrary(false);
    }
  };

  const handleDeleteMovie = async (movieId: string) => {
    try {
      setIsDeletingMovie(true);
      await apiClient.delete(`/movies/${movieId}`);
      setLibrary((prev) => prev.filter((m) => m.id !== movieId));
      setMovieToDelete(null);
      toast.success('Movie deleted successfully.', { icon: '🗑️' });
      fetchLibrary();
    } catch (err: any) {
      const message =
        err.response?.data?.message || 'Could not delete movie. Please try again.';
      toast.error(message, { icon: '⚠️', duration: 5000 });
    } finally {
      setIsDeletingMovie(false);
    }
  };

  // Polling for processing movies
  useEffect(() => {
    const hasActiveJobs = library.some(
      (m) =>
        m.processingStatus === 'uploaded' ||
        m.processingStatus === 'processing' ||
        m.processingStage === 'analyzing' ||
        m.processingStage === 'preparing_first_playable' ||
        m.processingStage === 'adaptive_processing' ||
        (m.processingStatus === 'playable' && !m.manifestUrl)
    );
    if (!hasActiveJobs) return;

    const interval = setInterval(async () => {
      try {
        const res = await apiClient.get('/movies');
        setLibrary(res.data || []);
      } catch {
        // quiet error
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [library]);

  const createRoom = () => {
    if (!name.trim()) {
      toast.error('Please enter your nickname');
      return;
    }
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    setRoomCode(code);
    setRoomCreated(true);

    const session = localStorage.getItem('user');
    const userData = session ? JSON.parse(session) : null;
    localStorage.setItem(
      'user',
      JSON.stringify({
        ...(userData || {}),
        username: name.trim(),
        id: userData?.id || `usr_${Date.now()}`,
      }),
    );

    toast.success('Watch room created successfully!', { icon: '🎉' });
  };

  const copyCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast.success('Room code copied to clipboard!');
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading) return; // Prevent duplicate uploads

    if (!selectedFile || !uploadTitle.trim()) {
      toast.error('Please select a file and enter a title');
      return;
    }

    if (selectedFile.size > maxUploadBytes) {
      toast.error(`Movie is too large. Maximum allowed size is ${maxUploadLabel}.`, { icon: '⚠️' });
      return;
    }

    // Ensure user is authenticated before attempting protected movie upload
    const token =
      localStorage.getItem('token') ||
      (() => {
        try {
          const u = JSON.parse(localStorage.getItem('user') || '{}');
          return u && typeof u.token === 'string' && u.token !== 'dev-token' ? u.token : null;
        } catch {
          return null;
        }
      })();

    if (!token) {
      toast.error('Please sign in to upload movies to your account', { icon: '🔒' });
      navigate('/login');
      return;
    }

    const formData = new FormData();
    formData.append('video', selectedFile);
    formData.append('title', uploadTitle);
    formData.append('description', uploadDescription);
    subtitleFiles.forEach((file) => {
      formData.append('subtitles', file);
    });

    setUploading(true);
    setUploadProgress(0);

    try {
      const res = await apiClient.post('/movies/upload', formData, {
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) {
            const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
            setUploadProgress(percent);
          }
        },
      });

      const createdMovie = res.data;
      toast.success(`Movie "${createdMovie.title || uploadTitle}" uploaded! Processing started.`, { icon: '🚀' });
      setSelectedFile(null);
      setSubtitleFiles([]);
      setUploadTitle('');
      setUploadDescription('');
      setStreamMode('library');
      await fetchLibrary();
    } catch (err: any) {
      console.error('[Host Upload Error]:', err);
      toast.error(err.response?.data?.message || err.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handlePlayMovie = (movie: any) => {
    const isReadyAdaptive = movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl;
    const movieMeta = {
      movieId: movie.id,
      movieName: movie.title,
      sourceType: 'upload',
      processingStatus: movie.processingStatus || (isReadyAdaptive ? 'ready_adaptive' : 'ready_original_only'),
      processingStage: movie.processingStage,
      firstPlayableEta: movie.firstPlayableEta,
      fullDashEta: movie.fullDashEta,
      encodingSpeed: movie.encodingSpeed,
      manifestUrl: isReadyAdaptive ? movie.manifestUrl : undefined,
      videoUrl: movie.playableUrl || movie.videoUrl || movie.originalUrl,
      isOriginalPlayable: movie.isOriginalPlayable,
      isInstantPlayReady: movie.isInstantPlayReady,
      playableUrl: movie.playableUrl,
      subtitles: movie.subtitles || [],
      audioTracks: movie.audioTracks || [],
    };

    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const handleStartScreening = (items: ScreeningItem[], screeningName: string) => {
    if (!items || items.length === 0) return;
    const firstItem = items[0];
    const isReadyAdaptive = firstItem.sourceType === 'upload' && !!firstItem.manifestUrl;
    const movieMeta = {
      movieId: firstItem.movieId,
      movieName: firstItem.movieName,
      sourceType: firstItem.sourceType,
      provider: firstItem.provider,
      videoId: firstItem.videoId,
      manifestUrl: isReadyAdaptive ? firstItem.manifestUrl : undefined,
      videoUrl: firstItem.videoUrl,
      subtitles: firstItem.subtitles || [],
      audioTracks: firstItem.audioTracks || [],
    };

    const session = ScreeningController.createSession(items, screeningName);

    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    localStorage.setItem(`room_screening_${roomCode}`, JSON.stringify(session));
    toast.success(`Screening "${screeningName}" created with ${items.length} videos!`, { icon: '🎬' });
    navigate(`/room/${roomCode}`);
  };

  const handlePlayUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = videoUrl.trim();
    if (!cleanUrl) {
      toast.error('Please enter a video URL');
      return;
    }

    const ytInfo = parseYouTubeUrl(cleanUrl);
    let movieMeta: any;

    if (ytInfo) {
      movieMeta = {
        movieId: `yt_${ytInfo.videoId}`,
        movieName: urlTitle.trim() || `YouTube Video (${ytInfo.videoId})`,
        sourceType: 'youtube',
        provider: 'youtube',
        videoId: ytInfo.videoId,
        originalUrl: cleanUrl,
        videoUrl: cleanUrl,
      };
      toast.success('YouTube stream initialized!', { icon: '▶️' });
    } else {
      movieMeta = {
        movieId: `url_${Date.now()}`,
        movieName: urlTitle.trim() || 'Online Stream',
        sourceType: 'url',
        videoUrl: cleanUrl,
      };
    }

    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const handlePlayLocal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localFile) {
      toast.error('Please select a local video file');
      return;
    }
    const v = document.createElement('video');
    const ext = localFile.name.split('.').pop()?.toLowerCase();
    const isStandardNative = ext === 'mp4' || ext === 'webm' || ext === 'ogg' || ext === 'mp3' || ext === 'wav';
    const canPlay = localFile.type ? v.canPlayType(localFile.type) : '';
    if (!isStandardNative && canPlay === '') {
      toast((_t) => (
        <div className="text-xs">
          <p className="font-semibold text-lavender-100">Notice: {ext?.toUpperCase()} might not be natively decodable by your browser.</p>
          <p className="text-lavender-300/70 mt-1">If video fails to play, use "Upload Movie" for automatic server-side DASH normalization.</p>
        </div>
      ), { duration: 6000 });
    }

    const subtitles = localSubtitleFile ? [{
      id: 'local_sub',
      label: localSubtitleFile.name.replace(/\.[^/.]+$/, '') || 'Local Subtitles',
      language: 'local',
      src: URL.createObjectURL(localSubtitleFile),
      kind: 'subtitles' as const,
      default: true,
    }] : [];

    const movieMeta = {
      movieId: `local_${Date.now()}`,
      movieName: localFile.name,
      sourceType: 'local',
      videoUrl: URL.createObjectURL(localFile),
      subtitles,
    };
    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const handlePlayPcStream = (selection: PcStreamSelection) => {
    const movieMeta = {
      movieId: selection.movieId,
      movieName: selection.movieName,
      sourceType: 'lan',
      provider: 'lan',
      videoUrl: selection.videoUrl,
      fileSize: selection.fileSize,
      format: selection.format,
      pcConnectionMode: selection.connectionMode || 'local',
      subtitles: [],
    };
    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const filteredLibrary = library
    .filter((m) => (m.title || m.movieName || '').toLowerCase().includes(searchQuery.toLowerCase()))
    .sort((a, b) => {
      if (sortBy === 'date')
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      if (sortBy === 'name') return (a.title || '').localeCompare(b.title || '');
      if (sortBy === 'size') return (b.fileSize || 0) - (a.fileSize || 0);
      return 0;
    });

  function formatBytes(bytes?: number) {
    if (!bytes) return '0 MB';
    const mb = bytes / 1024 / 1024;
    if (mb >= 1024) return (mb / 1024).toFixed(2) + ' GB';
    return mb.toFixed(1) + ' MB';
  }

  return (
    <div className="flex-1 flex flex-col justify-center items-center px-6 py-12 relative z-10">
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="w-full max-w-3xl border border-burgundy-900/40 bg-gradient-to-b from-burgundy-900/35 to-burgundy-950/60 p-8 md:p-10 rounded-3xl backdrop-blur-md shadow-2xl shadow-black/60 relative overflow-hidden"
      >
        <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-lavender-500/20 to-transparent" />

        <div className="text-center mb-8">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-maroon-700 to-burgundy-900 text-lavender-300 shadow-md mb-4 border border-maroon-600/30">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-lavender-50">
            {roomCreated ? 'Select Media' : 'Create Watch Room'}
          </h1>
          <p className="text-sm font-light text-lavender-200/50 mt-2">
            {roomCreated
              ? 'Share the room code and select a video to begin the show.'
              : 'Enter your nickname to establish a synchronized viewing session.'}
          </p>
        </div>

        <AnimatePresence mode="wait">
          {!roomCreated ? (
            <motion.div
              key="setup"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.4 }}
              className="space-y-6"
            >
              <div className="space-y-2">
                <label className="text-xs font-semibold tracking-wider text-lavender-200/70 uppercase pl-1">
                  Host Nickname
                </label>
                <div className="relative flex items-center">
                  <User className="absolute left-4 text-lavender-400/50 h-5 w-5 pointer-events-none" />
                  <input
                    className="w-full pl-12 pr-4 py-4 rounded-2xl bg-burgundy-950/60 border border-burgundy-900/60 focus:border-lavender-400/60 focus:ring-2 focus:ring-lavender-400/10 text-lavender-100 placeholder-lavender-200/30 outline-none transition-all duration-300 text-sm"
                    placeholder="Enter your name..."
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && createRoom()}
                  />
                </div>
              </div>

              <button
                onClick={createRoom}
                className="group w-full flex items-center justify-center gap-2 bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold py-4 rounded-2xl transition-all duration-300 hover:scale-[1.01] shadow-xl shadow-maroon-950/40 hover:shadow-maroon-850/20 cursor-pointer"
              >
                <span>Create Session</span>
                <ChevronRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="media-select"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.4 }}
              className="space-y-6"
            >
              {/* Room Code Badge */}
              <div className="flex items-center justify-between rounded-2xl bg-burgundy-950/80 border border-burgundy-900/50 px-5 py-4">
                <div>
                  <p className="text-xs font-semibold text-lavender-200/50 uppercase tracking-wider">
                    Share Room Code
                  </p>
                  <p className="text-2xl font-black text-lavender-300 tracking-wider mt-1 font-mono">
                    {roomCode}
                  </p>
                </div>
                <button
                  onClick={copyCode}
                  className={`flex h-11 items-center gap-2 px-4 rounded-xl border transition-all duration-300 cursor-pointer ${
                    copied
                      ? 'bg-emerald-950/20 border-emerald-500/40 text-emerald-400'
                      : 'bg-maroon-900/20 border-maroon-700/30 text-lavender-200 hover:bg-maroon-800/40 hover:text-white'
                  }`}
                >
                  {copied ? (
                    <>
                      <Check className="h-4.5 w-4.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-4.5 w-4.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>

              {/* Mode Selection Tabs (5 tabs) */}
              <div className="grid grid-cols-5 gap-1.5 bg-burgundy-950/60 p-1.5 rounded-xl border border-burgundy-900/40">
                <button
                  type="button"
                  onClick={() => setStreamMode('library')}
                  className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    streamMode === 'library'
                      ? 'bg-maroon-700 text-white shadow-md'
                      : 'text-lavender-200/60 hover:text-white'
                  }`}
                >
                  📚 Library
                </button>
                <button
                  type="button"
                  onClick={() => setStreamMode('upload')}
                  className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    streamMode === 'upload'
                      ? 'bg-maroon-700 text-white shadow-md'
                      : 'text-lavender-200/60 hover:text-white'
                  }`}
                >
                  📁 Upload
                </button>
                <button
                  type="button"
                  onClick={() => setStreamMode('url')}
                  className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    streamMode === 'url'
                      ? 'bg-maroon-700 text-white shadow-md'
                      : 'text-lavender-200/60 hover:text-white'
                  }`}
                >
                  🔗 URL
                </button>
                <button
                  type="button"
                  onClick={() => setStreamMode('local')}
                  className={`py-2 px-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    streamMode === 'local'
                      ? 'bg-maroon-700 text-white shadow-md'
                      : 'text-lavender-200/60 hover:text-white'
                  }`}
                >
                  💻 Local File
                </button>
                <button
                  type="button"
                  data-testid="pc-stream-tab"
                  onClick={() => setStreamMode('pc')}
                  className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer ${
                    streamMode === 'pc'
                      ? 'bg-maroon-700 text-white shadow-md'
                      : 'text-lavender-200/60 hover:text-white'
                  }`}
                >
                  🖥️ My PC
                </button>
              </div>

              {/* 1. MY LIBRARY TAB */}
              {streamMode === 'library' && (
                <div className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5">
                  {/* 🎬 PRE-SHOW SCREENING BANNER */}
                  <div
                    id="pre-show-screening-banner"
                    className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-purple-950/90 via-burgundy-950/95 to-maroon-950/90 border border-pink-500/40 p-5 shadow-2xl transition-all hover:border-pink-500/60"
                  >
                    <div className="absolute -right-8 -bottom-8 w-36 h-36 rounded-full bg-pink-600/15 blur-3xl pointer-events-none" />
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2.5">
                          <span className="text-xl">🎬</span>
                          <h3 className="text-sm sm:text-base font-black text-white tracking-wide flex items-center gap-2">
                            PRE-SHOW SCREENING
                            <span className="px-2 py-0.5 rounded-full bg-pink-500/20 border border-pink-500/40 text-[10px] font-bold text-pink-300 uppercase tracking-wider">
                              Cinema Mode
                            </span>
                          </h3>
                        </div>
                        <p className="text-xs text-lavender-200/90 max-w-lg leading-relaxed">
                          Create a cinema-style trailer/pre-show before your main movie. Sequence multiple videos from your library to play automatically.
                        </p>
                      </div>
                      <button
                        id="create-pre-show-btn"
                        type="button"
                        onClick={() => setShowPreShowModal(true)}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white text-xs font-bold shadow-lg shadow-pink-600/30 hover:shadow-pink-600/50 transition-all cursor-pointer shrink-0"
                      >
                        <Sparkles className="w-4 h-4 text-pink-200" />
                        <span>+ Create Pre-Show</span>
                      </button>
                    </div>
                  </div>
                  {/* Search Bar & Sort */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lavender-400/40 h-4 w-4" />
                      <input
                        type="text"
                        placeholder="Search movies..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-10 pr-4 py-2 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                      />
                    </div>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as any)}
                      className="px-3 py-2 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-200 focus:outline-none"
                    >
                      <option value="date">Sort by Date</option>
                      <option value="name">Sort by Name</option>
                      <option value="size">Sort by Size</option>
                    </select>
                  </div>

                  {/* Movies List / Grid */}
                  {loadingLibrary ? (
                    <div className="py-12 text-center text-lavender-400/50">
                      <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-maroon-500" />
                      <p className="text-xs">Loading movie catalog...</p>
                    </div>
                  ) : filteredLibrary.length === 0 ? (
                    <div className="py-12 text-center rounded-2xl border border-dashed border-burgundy-900/50 bg-burgundy-950/30">
                      <FileVideo className="w-10 h-10 text-lavender-400/30 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-lavender-200">No movies found</p>
                      <p className="text-xs text-lavender-400/50 mt-1">
                        Switch to the Upload tab to add your first movie.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-h-96 overflow-y-auto pr-1">
                      {filteredLibrary.map((movie) => (
                        <div
                          key={movie.id}
                          className="flex items-center gap-3.5 p-3 rounded-2xl bg-burgundy-950/70 border border-burgundy-900/50 hover:border-maroon-700/50 transition-all group"
                        >
                          <div className="w-14 h-14 rounded-xl bg-burgundy-900/60 border border-burgundy-800/40 flex items-center justify-center text-lavender-300 shrink-0 relative overflow-hidden">
                            {movie.thumbnailUrl ? (
                              <img
                                src={movie.thumbnailUrl}
                                alt={movie.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FileVideo className="w-6 h-6 text-maroon-400" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <h3
                              className="text-xs font-bold text-lavender-100 truncate"
                              title={movie.title}
                            >
                              {movie.title}
                            </h3>
                            <p className="text-[10px] text-lavender-400/60 mt-0.5">
                              {formatBytes(movie.fileSize)} •{' '}
                              {new Date(movie.createdAt || Date.now()).toLocaleDateString()}
                            </p>
                            <div className="mt-1.5">
                              <ProcessingStatusBadge
                                status={movie.processingStatus}
                                progress={movie.processingProgress}
                                stage={movie.processingStage}
                                firstPlayableEta={movie.firstPlayableEta}
                                fullDashEta={movie.fullDashEta}
                                encodingSpeed={movie.encodingSpeed}
                                isOriginalPlayable={movie.isOriginalPlayable}
                                isInstantPlayReady={movie.isInstantPlayReady}
                                renditions={movie.renditions}
                                onRetry={async () => {
                                  try {
                                    await apiClient.post(`/movies/${movie.id}/retry-processing`);
                                    toast.success('Retrying adaptive processing...');
                                    fetchLibrary();
                                  } catch (err: any) {
                                    toast.error(err.response?.data?.message || 'Failed to retry');
                                  }
                                }}
                              />
                            </div>
                          </div>

                          <div className="flex flex-col gap-1.5 shrink-0">
                            {(() => {
                              const isPlayable =
                                (movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl) ||
                                movie.processingStatus === 'ready_original_only' ||
                                movie.processingStatus === 'playable' ||
                                Boolean(movie.isInstantPlayReady) ||
                                Boolean(movie.isOriginalPlayable);

                              return (
                                <button
                                  type="button"
                                  disabled={!isPlayable}
                                  onClick={() => isPlayable && handlePlayMovie(movie)}
                                  className={`p-2 rounded-xl text-white shadow-md transition-all flex items-center justify-center ${
                                    isPlayable
                                      ? 'bg-maroon-700 hover:bg-maroon-600 hover:scale-105 cursor-pointer'
                                      : 'bg-burgundy-900/40 text-lavender-400/40 cursor-not-allowed opacity-60'
                                  }`}
                                  title={isPlayable ? `Play ${movie.title} in watch room` : 'Preparing video for playback...'}
                                  aria-label={`Play ${movie.title}`}
                                >
                                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                </button>
                              );
                            })()}

                            {(!movie.userId || (currentUser && movie.userId === currentUser.id)) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMovieToDelete(movie);
                                }}
                                className="p-2 rounded-xl bg-burgundy-900/60 hover:bg-red-950/80 text-lavender-400 hover:text-red-400 border border-burgundy-800/40 hover:border-red-800/60 shadow-sm transition-all hover:scale-105 cursor-pointer flex items-center justify-center"
                                title="Delete movie"
                                aria-label={`Delete ${movie.title}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 2. UPLOAD TAB */}
              {streamMode === 'upload' && (
                <form
                  onSubmit={handleUploadFile}
                  className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5"
                >
                  <label className="border-2 border-dashed border-burgundy-900/60 hover:border-maroon-600/60 rounded-2xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors bg-burgundy-950/30">
                    <input
                      type="file"
                      accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.avi,.wmv,.flv,.m4v,.ts,.mpeg,.mpg,.3gp,.ogv,.mp3,.aac,.m4a,.wav,.flac,.ogg,.opus,.wma,.alac,.web3mp"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          const file = e.target.files[0];
                          if (file.size > maxUploadBytes) {
                            const fileSizeFormatted =
                              file.size >= 1024 * 1024 * 1024
                                ? (file.size / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
                                : (file.size / (1024 * 1024)).toFixed(1) + ' MB';
                            toast.error(
                              `Movie is too large (${fileSizeFormatted}). Maximum allowed size is ${maxUploadLabel}.`,
                              { icon: '⚠️', duration: 5000 }
                            );
                            e.target.value = '';
                            setSelectedFile(null);
                            return;
                          }
                          setSelectedFile(file);
                          if (!uploadTitle) {
                            setUploadTitle(file.name.replace(/\.[^/.]+$/, ''));
                          }
                        }
                      }}
                    />
                    <UploadCloud className="w-10 h-10 text-maroon-500 mb-2" />
                    <p className="text-sm font-semibold text-lavender-200">
                      {selectedFile ? selectedFile.name : 'Click or drop video to upload'}
                    </p>
                    <p className="text-xs text-lavender-400/50 mt-1">
                      MP4, MKV, WebM up to {maxUploadLabel} • Multi-bitrate DASH fMP4 transcode
                    </p>
                  </label>

                  <div className="space-y-2">
                    <input
                      type="text"
                      placeholder="Movie Title"
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-sm text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                    />
                    <textarea
                      placeholder="Description (Optional)"
                      value={uploadDescription}
                      onChange={(e) => setUploadDescription(e.target.value)}
                      rows={2}
                      className="w-full px-4 py-2 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600 resize-none"
                    />
                  </div>

                  {/* Optional Subtitles (.vtt) */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-lavender-300 uppercase tracking-wider">
                      Subtitles (Optional WebVTT)
                    </label>
                    <label className="border border-dashed border-burgundy-900/60 hover:border-maroon-600/60 rounded-xl p-3 flex items-center justify-between cursor-pointer transition-colors bg-burgundy-950/30">
                      <input
                        type="file"
                        accept=".vtt"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files) {
                            setSubtitleFiles(Array.from(e.target.files));
                          }
                        }}
                      />
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-maroon-900/50 border border-maroon-700/40 text-lavender-200 shrink-0">
                          CC
                        </span>
                        <span className="text-xs text-lavender-200 truncate">
                          {subtitleFiles.length > 0
                            ? `${subtitleFiles.length} file(s): ${subtitleFiles.map((f) => f.name).join(', ')}`
                            : 'Attach .vtt subtitle files (e.g. en.vtt, hi.vtt)'}
                        </span>
                      </div>
                      <span className="text-xs text-lavender-400/60 hover:text-lavender-200 shrink-0 ml-2">
                        {subtitleFiles.length > 0 ? 'Change' : 'Browse'}
                      </span>
                    </label>
                  </div>

                  {uploading && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-lavender-300">
                        <span>{uploadProgress >= 100 ? 'Finalizing on server...' : 'Uploading...'}</span>
                        <span>{uploadProgress}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-burgundy-900 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-maroon-600 to-lavender-400 transition-all duration-200"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={uploading || !selectedFile}
                    className="w-full py-3.5 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-sm shadow-lg transition-all disabled:opacity-50 cursor-pointer"
                  >
                    {uploading
                      ? uploadProgress >= 100
                        ? 'Finalizing on server...'
                        : `Uploading (${uploadProgress}%)`
                      : 'Upload & Transcode'}
                  </button>
                </form>
              )}

              {/* 3. URL TAB */}
              {streamMode === 'url' && (
                <form
                  onSubmit={handlePlayUrl}
                  className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5"
                >
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-lavender-300 uppercase tracking-wider">
                      Video Direct Stream URL
                    </label>
                    <input
                      type="url"
                      placeholder="https://example.com/stream/video.mp4 or .m3u8"
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-sm text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                    />
                    <input
                      type="text"
                      placeholder="Stream Title (Optional)"
                      value={urlTitle}
                      onChange={(e) => setUrlTitle(e.target.value)}
                      className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/50 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                    />
                  </div>

                  <p className="text-[11px] text-lavender-400/60 leading-relaxed">
                    Enter direct HTTPS video or HLS streams. Please verify you have authorization to
                    stream the content.
                  </p>

                  <button
                    type="submit"
                    className="w-full py-3.5 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-sm shadow-lg transition-all cursor-pointer"
                  >
                    Start Watch Party from URL
                  </button>
                </form>
              )}

              {/* 4. LOCAL FILE TAB */}
              {streamMode === 'local' && (
                <form
                  onSubmit={handlePlayLocal}
                  className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5"
                >
                  <label className="border-2 border-dashed border-burgundy-900/60 hover:border-maroon-600/60 rounded-2xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors bg-burgundy-950/30">
                    <input
                      type="file"
                      accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.avi,.wmv,.flv,.m4v,.ts,.mpeg,.mpg,.3gp,.ogv,.mp3,.aac,.m4a,.wav,.flac,.ogg,.opus,.wma,.alac,.web3mp"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          setLocalFile(e.target.files[0]);
                        }
                      }}
                    />
                    <HardDrive className="w-10 h-10 text-maroon-500 mb-2" />
                    <p className="text-sm font-semibold text-lavender-200">
                      {localFile ? localFile.name : 'Select Local Video File'}
                    </p>
                    <p className="text-xs text-lavender-400/50 mt-1">
                      Plays directly from your local disk without cloud upload
                    </p>
                  </label>

                  {/* Optional Local Subtitles (.vtt) */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-lavender-300 uppercase tracking-wider">
                      Subtitles (Optional WebVTT)
                    </label>
                    <label className="border border-dashed border-burgundy-900/60 hover:border-maroon-600/60 rounded-xl p-3 flex items-center justify-between cursor-pointer transition-colors bg-burgundy-950/30">
                      <input
                        type="file"
                        accept=".vtt"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            setLocalSubtitleFile(e.target.files[0]);
                          }
                        }}
                      />
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-maroon-900/50 border border-maroon-700/40 text-lavender-200 shrink-0">
                          CC
                        </span>
                        <span className="text-xs text-lavender-200 truncate">
                          {localSubtitleFile
                            ? localSubtitleFile.name
                            : 'Attach optional local .vtt file'}
                        </span>
                      </div>
                      <span className="text-xs text-lavender-400/60 hover:text-lavender-200 shrink-0 ml-2">
                        {localSubtitleFile ? 'Change' : 'Browse'}
                      </span>
                    </label>
                  </div>

                  <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/20 text-amber-300 text-xs leading-relaxed">
                    <strong>Local File Note:</strong> This video plays locally on your machine.
                    Remote participants cannot access host disk media without a direct peer sharing
                    channel.
                  </div>

                  <button
                    type="submit"
                    disabled={!localFile}
                    className="w-full py-3.5 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-sm shadow-lg transition-all disabled:opacity-50 cursor-pointer"
                  >
                    Start Local Streaming
                  </button>
                </form>
              )}

              {/* 5. STREAM FROM MY PC TAB (Local Network Media Server) */}
              {streamMode === 'pc' && (
                <div
                  data-testid="pc-stream-panel"
                  className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5"
                >
                  <PcStreamPanel onSelectMovie={handlePlayPcStream} />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Delete Movie Confirmation Modal */}
      <DeleteMovieModal
        isOpen={!!movieToDelete}
        movie={movieToDelete}
        onClose={() => {
          if (!isDeletingMovie) setMovieToDelete(null);
        }}
        onConfirm={handleDeleteMovie}
        isDeleting={isDeletingMovie}
      />

      {/* Pre-Show Screening Creation Modal */}
      <CreatePreShowModal
        isOpen={showPreShowModal}
        onClose={() => setShowPreShowModal(false)}
        onStartScreening={handleStartScreening}
      />
    </div>
  );
}
