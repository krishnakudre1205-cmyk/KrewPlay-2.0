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
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ProcessingStatusBadge } from '../../components/movie/ProcessingStatusBadge';
import { apiClient } from '../../services/api';

export default function Host() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [roomCreated, setRoomCreated] = useState(false);
  const [copied, setCopied] = useState(false);

  // Tabs: library, upload, url, local
  const [streamMode, setStreamMode] = useState<'library' | 'upload' | 'url' | 'local'>('library');

  // Library State
  const [library, setLibrary] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'size'>('date');
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  // Upload State
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [subtitleFiles, setSubtitleFiles] = useState<File[]>([]);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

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
      } catch {
        setName('');
      }
    }
    fetchLibrary();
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

  // Polling for processing movies
  useEffect(() => {
    const hasActiveJobs = library.some(
      (m) => m.processingStatus === 'uploaded' || m.processingStatus === 'processing',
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
    if (!selectedFile || !uploadTitle.trim()) {
      toast.error('Please select a file and enter a title');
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
      await apiClient.post('/movies/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) {
            const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
            setUploadProgress(percent);
          }
        },
      });

      toast.success('Movie uploaded successfully! Transcoding queued.', { icon: '🚀' });
      setSelectedFile(null);
      setSubtitleFiles([]);
      setUploadTitle('');
      setUploadDescription('');
      setStreamMode('library');
      fetchLibrary();
    } catch (err: any) {
      console.error(err);
      toast.error(err.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handlePlayMovie = (movie: any) => {
    const movieMeta = {
      movieId: movie.id,
      movieName: movie.title,
      sourceType: 'upload',
      manifestUrl: movie.manifestUrl || `/storage/${movie.id}/manifest.mpd`,
      videoUrl: movie.originalUrl,
      subtitles: movie.subtitles || [],
    };

    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const handlePlayUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoUrl.trim()) {
      toast.error('Please enter a video URL');
      return;
    }
    const movieMeta = {
      movieId: `url_${Date.now()}`,
      movieName: urlTitle.trim() || 'Online Stream',
      sourceType: 'url',
      videoUrl: videoUrl.trim(),
    };
    localStorage.setItem(`room_movie_${roomCode}`, JSON.stringify(movieMeta));
    navigate(`/room/${roomCode}`);
  };

  const handlePlayLocal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localFile) {
      toast.error('Please select a local video file');
      return;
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

              {/* Mode Selection Tabs (4 tabs) */}
              <div className="grid grid-cols-4 gap-2 bg-burgundy-950/60 p-1.5 rounded-xl border border-burgundy-900/40">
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
              </div>

              {/* 1. MY LIBRARY TAB */}
              {streamMode === 'library' && (
                <div className="space-y-4 rounded-2xl bg-burgundy-950/40 border border-burgundy-900/40 p-5">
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
                              />
                            </div>
                          </div>

                          <button
                            onClick={() => handlePlayMovie(movie)}
                            className="p-2.5 rounded-xl bg-maroon-700 hover:bg-maroon-600 text-white shadow-md transition-transform group-hover:scale-105 shrink-0 cursor-pointer"
                            title="Select movie for watch room"
                          >
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </button>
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
                      accept="video/mp4,video/mkv,video/webm,video/quicktime"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          const file = e.target.files[0];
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
                      MP4, MKV, WebM up to 10GB • Multi-bitrate DASH fMP4 transcode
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
                        <span>Uploading...</span>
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
                    {uploading ? `Uploading (${uploadProgress}%)` : 'Upload & Transcode'}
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
                      accept="video/mp4,video/webm,video/ogg"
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
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
