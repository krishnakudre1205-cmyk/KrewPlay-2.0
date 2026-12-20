import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Film,
  Search,
  X,
  Play,
  Check,
  Link,
  HardDrive,
  Loader2,
  FileVideo,
  AlertTriangle,
  Wifi,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../services/api';
import { ProcessingStatusBadge } from '../movie/ProcessingStatusBadge';
import { parseYouTubeUrl } from '../../streaming/youtube/youtubeUrl';
import { RoomMovieMeta } from '../../types';
import { PcStreamPanel, PcStreamSelection } from '../movie/PcStreamPanel';

interface ChangeMovieModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentMovieId?: string;
  currentMovieName?: string;
  roomCode: string;
  onSelectMovie: (newMeta: RoomMovieMeta) => void;
}

export const ChangeMovieModal: React.FC<ChangeMovieModalProps> = ({
  isOpen,
  onClose,
  currentMovieId,
  currentMovieName,
  roomCode,
  onSelectMovie,
}) => {
  const [activeTab, setActiveTab] = useState<'library' | 'url' | 'local' | 'pc'>('library');

  // Library State
  const [library, setLibrary] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'size'>('date');
  const [loadingLibrary, setLoadingLibrary] = useState(false);

  // URL State
  const [videoUrl, setVideoUrl] = useState('');
  const [urlTitle, setUrlTitle] = useState('');

  // Local File State
  const [localFile, setLocalFile] = useState<File | null>(null);

  useEffect(() => {
    if (isOpen && activeTab === 'library') {
      fetchLibrary();
    }
  }, [isOpen, activeTab]);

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

  const formatBytes = (bytes?: number) => {
    if (!bytes) return '0 MB';
    const mb = bytes / 1024 / 1024;
    if (mb >= 1024) return (mb / 1024).toFixed(2) + ' GB';
    return mb.toFixed(1) + ' MB';
  };

  const handleSelectUploadedMovie = (movie: any) => {
    // 1. Same Movie No-Op Check
    if (currentMovieId && movie.id === currentMovieId) {
      toast('This movie is already playing in the room.', { icon: 'ℹ️' });
      onClose();
      return;
    }

    // 2. Readiness Check
    const isReadyAdaptive = movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl;
    const isReadyOriginal = movie.processingStatus === 'ready_original_only' || Boolean(movie.isOriginalPlayable);
    const isInstantPlay = Boolean(movie.isInstantPlayReady) || movie.processingStatus === 'playable';

    if (!isReadyAdaptive && !isReadyOriginal && !isInstantPlay) {
      if (movie.processingStatus === 'processing' || movie.processingStatus === 'uploaded') {
        toast.error('This video is being prepared for playback. Please wait or select a ready movie.');
      } else {
        toast.error('This movie is not ready for playback.');
      }
      return;
    }

    const movieMeta: RoomMovieMeta = {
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
      audioTracks: movie.audioTracks || [],
      subtitles: movie.subtitles || [],
    };

    onSelectMovie(movieMeta);
    onClose();
  };

  const handleSelectUrlMovie = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = videoUrl.trim();
    if (!cleanUrl) {
      toast.error('Please enter a video URL');
      return;
    }

    const ytInfo = parseYouTubeUrl(cleanUrl);
    let movieMeta: RoomMovieMeta;

    if (ytInfo && ytInfo.videoId) {
      movieMeta = {
        movieId: `yt_${ytInfo.videoId}`,
        movieName: urlTitle.trim() || 'YouTube Stream',
        sourceType: 'youtube',
        provider: 'youtube',
        videoId: ytInfo.videoId,
        originalUrl: cleanUrl,
        videoUrl: cleanUrl,
      };
      toast.success('Switching to YouTube stream!', { icon: '▶️' });
    } else {
      movieMeta = {
        movieId: `url_${Date.now()}`,
        movieName: urlTitle.trim() || 'Online Stream',
        sourceType: 'url',
        provider: 'url',
        videoUrl: cleanUrl,
      };
      toast.success('Switching to video stream!', { icon: '▶️' });
    }

    onSelectMovie(movieMeta);
    onClose();
  };

  const handleSelectLocalFile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localFile) {
      toast.error('Please select a local video file');
      return;
    }

    const movieMeta: RoomMovieMeta = {
      movieId: `local_${Date.now()}`,
      movieName: localFile.name,
      sourceType: 'local',
      provider: 'local',
      videoUrl: URL.createObjectURL(localFile),
      subtitles: [],
    };

    toast.success(`Selected local file "${localFile.name}"`, { icon: '💻' });
    onSelectMovie(movieMeta);
    onClose();
  };

  const handleSelectPcMovie = (selection: PcStreamSelection) => {
    const movieMeta: RoomMovieMeta = {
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
    toast.success(`Streaming "${selection.movieName}" from PC`, { icon: '🖥️' });
    onSelectMovie(movieMeta);
    onClose();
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

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        id="change-movie-modal"
        data-testid="change-movie-modal"
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 20 }}
          transition={{ duration: 0.25 }}
          className="relative w-full max-w-2xl bg-gradient-to-b from-burgundy-950/95 to-black/95 border border-burgundy-900/60 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-burgundy-900/40 bg-burgundy-950/50">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-maroon-700/30 border border-maroon-600/40 flex items-center justify-center text-maroon-400">
                <Film className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  Change Movie
                  <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-burgundy-900/60 text-lavender-300 border border-burgundy-800/40">
                    Room {roomCode}
                  </span>
                </h2>
                <p className="text-xs text-lavender-300/60 mt-0.5">
                  Currently playing: <span className="text-lavender-200 font-medium">{currentMovieName || 'None'}</span>
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-2 rounded-xl text-lavender-400 hover:text-white hover:bg-burgundy-900/40 transition-colors cursor-pointer"
              title="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Tab Selector */}
          <div className="flex flex-wrap items-center gap-2 px-6 pt-4 pb-2">
            <button
              onClick={() => setActiveTab('library')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'library'
                  ? 'bg-maroon-700 text-white shadow-md'
                  : 'text-lavender-300/60 hover:text-white hover:bg-burgundy-900/30'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>KrewPlay Library</span>
            </button>

            <button
              onClick={() => setActiveTab('url')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'url'
                  ? 'bg-maroon-700 text-white shadow-md'
                  : 'text-lavender-300/60 hover:text-white hover:bg-burgundy-900/30'
              }`}
            >
              <Link className="w-3.5 h-3.5" />
              <span>Video URL / YouTube</span>
            </button>

            <button
              onClick={() => setActiveTab('local')}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'local'
                  ? 'bg-maroon-700 text-white shadow-md'
                  : 'text-lavender-300/60 hover:text-white hover:bg-burgundy-900/30'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Local File</span>
            </button>

            <button
              onClick={() => setActiveTab('pc')}
              data-testid="change-movie-pc-tab"
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'pc'
                  ? 'bg-maroon-700 text-white shadow-md'
                  : 'text-lavender-300/60 hover:text-white hover:bg-burgundy-900/30'
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>Stream from My PC</span>
            </button>
          </div>

          {/* Modal Body */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {/* 1. KREWPLAY LIBRARY TAB */}
            {activeTab === 'library' && (
              <div className="space-y-4">
                {/* Search & Sort Bar */}
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lavender-400/40 h-4 w-4" />
                    <input
                      type="text"
                      placeholder="Search movie library..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full pl-10 pr-4 py-2 rounded-xl bg-burgundy-950/80 border border-burgundy-900/60 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                    />
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-burgundy-950/80 border border-burgundy-900/60 text-xs text-lavender-200 focus:outline-none"
                  >
                    <option value="date">Sort by Date</option>
                    <option value="name">Sort by Name</option>
                    <option value="size">Sort by Size</option>
                  </select>
                </div>

                {/* Library Items */}
                {loadingLibrary ? (
                  <div className="py-16 text-center text-lavender-400/50">
                    <Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-maroon-500" />
                    <p className="text-xs">Loading library...</p>
                  </div>
                ) : filteredLibrary.length === 0 ? (
                  <div className="py-16 text-center rounded-2xl border border-dashed border-burgundy-900/50 bg-burgundy-950/30">
                    <FileVideo className="w-10 h-10 text-lavender-400/30 mx-auto mb-3" />
                    <p className="text-sm font-semibold text-lavender-200">No movies found</p>
                    <p className="text-xs text-lavender-400/50 mt-1">
                      No movies matched your search query.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {filteredLibrary.map((movie) => {
                      const isCurrent = currentMovieId && movie.id === currentMovieId;
                      const isReady =
                        (movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl) ||
                        movie.processingStatus === 'ready_original_only' ||
                        movie.processingStatus === 'playable' ||
                        Boolean(movie.isInstantPlayReady) ||
                        Boolean(movie.isOriginalPlayable);

                      return (
                        <div
                          key={movie.id}
                          className={`flex items-center gap-3 p-3 rounded-2xl border transition-all ${
                            isCurrent
                              ? 'bg-maroon-950/30 border-maroon-600/50'
                              : 'bg-burgundy-950/70 border-burgundy-900/50 hover:border-burgundy-800'
                          }`}
                        >
                          <div className="w-12 h-12 rounded-xl bg-burgundy-900/60 border border-burgundy-800/40 flex items-center justify-center text-lavender-300 shrink-0 relative overflow-hidden">
                            {movie.thumbnailUrl ? (
                              <img
                                src={movie.thumbnailUrl}
                                alt={movie.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FileVideo className="w-5 h-5 text-maroon-400" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <h4
                              className="text-xs font-bold text-lavender-100 truncate"
                              title={movie.title}
                            >
                              {movie.title}
                            </h4>
                            <p className="text-[10px] text-lavender-400/60 mt-0.5">
                              {formatBytes(movie.fileSize)} •{' '}
                              {new Date(movie.createdAt || Date.now()).toLocaleDateString()}
                            </p>
                            <div className="mt-1">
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
                              />
                            </div>
                          </div>

                          {isCurrent ? (
                            <span className="px-2.5 py-1 rounded-lg bg-maroon-900/60 border border-maroon-700/40 text-[10px] font-bold text-maroon-200 shrink-0 flex items-center gap-1">
                              <Check className="w-3 h-3" />
                              Active
                            </span>
                          ) : (
                            <button
                              onClick={() => handleSelectUploadedMovie(movie)}
                              disabled={!isReady}
                              className={`p-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                                isReady
                                  ? 'bg-maroon-700 hover:bg-maroon-600 text-white shadow-md hover:scale-105'
                                  : 'bg-burgundy-900/40 text-lavender-500 cursor-not-allowed opacity-50'
                              }`}
                              title={isReady ? 'Select this movie' : 'Movie is still processing'}
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 2. PASTE URL / YOUTUBE TAB */}
            {activeTab === 'url' && (
              <form onSubmit={handleSelectUrlMovie} className="space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-lavender-200">
                    Video URL or YouTube Link
                  </label>
                  <input
                    type="url"
                    required
                    placeholder="https://www.youtube.com/watch?v=... or direct .mp4 URL"
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/60 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                  />
                  <p className="text-[10px] text-lavender-400/60">
                    Supports YouTube watch URLs, Shorts, and direct MP4/WebM video links.
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold text-lavender-200">
                    Display Title (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Big Buck Bunny"
                    value={urlTitle}
                    onChange={(e) => setUrlTitle(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/60 text-xs text-lavender-100 placeholder-lavender-400/40 focus:outline-none focus:border-maroon-600"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-xs shadow-lg transition-transform hover:scale-[1.02] cursor-pointer"
                >
                  Switch to URL Stream
                </button>
              </form>
            )}

            {/* 3. LOCAL FILE TAB */}
            {activeTab === 'local' && (
              <form onSubmit={handleSelectLocalFile} className="space-y-4">
                <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-300 flex items-start gap-3">
                  <AlertTriangle className="w-5 h-5 shrink-0 text-amber-400 mt-0.5" />
                  <div>
                    <p className="font-bold">Local Media Notice</p>
                    <p className="text-amber-300/80 mt-1">
                      Local media files remain on your device and cannot be streamed over the network to remote watchers.
                      Remote watchers will see a notice instructing them to ask the host to upload the movie to KrewPlay.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold text-lavender-200">
                    Select Local Video File
                  </label>
                  <input
                    type="file"
                    accept="video/*"
                    required
                    onChange={(e) => setLocalFile(e.target.files?.[0] || null)}
                    className="w-full px-4 py-2.5 rounded-xl bg-burgundy-950/80 border border-burgundy-900/60 text-xs text-lavender-200 file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-maroon-700 file:text-white hover:file:bg-maroon-600 cursor-pointer"
                  />
                </div>

                <button
                  type="submit"
                  disabled={!localFile}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white font-bold text-xs shadow-lg transition-transform hover:scale-[1.02] disabled:opacity-50 cursor-pointer"
                >
                  Switch to Local File
                </button>
              </form>
            )}

            {/* 4. STREAM FROM MY PC TAB */}
            {activeTab === 'pc' && (
              <div data-testid="change-movie-pc-panel">
                <PcStreamPanel onSelectMovie={handleSelectPcMovie} />
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
