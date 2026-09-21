import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Film,
  X,
  Play,
  Check,
  Search,
  ArrowUp,
  ArrowDown,
  Trash2,
  Clock,
  AlertCircle,
  Plus,
  Star,
  GripVertical,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../services/api';
import { Movie, ScreeningItem } from '../../types';
import { ScreeningController } from '../../screening/ScreeningController';
import { ProcessingStatusBadge } from '../movie/ProcessingStatusBadge';

interface CreatePreShowModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartScreening: (items: ScreeningItem[], name: string) => void;
}

export const CreatePreShowModal: React.FC<CreatePreShowModalProps> = ({
  isOpen,
  onClose,
  onStartScreening,
}) => {
  const [library, setLibrary] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [screeningName, setScreeningName] = useState('Cinema Pre-Show');
  const [selectedItems, setSelectedItems] = useState<ScreeningItem[]>([]);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      fetchLibrary();
    }
  }, [isOpen]);

  const fetchLibrary = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/movies');
      setLibrary(res.data || []);
    } catch {
      setLibrary([]);
    } finally {
      setLoading(false);
    }
  };

  const formatDuration = (sec?: number) => {
    if (!sec || sec <= 0) return '--:--';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleToggleMovieSelection = (movie: Movie) => {
    const isReadyAdaptive = movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl;
    const isReadyOriginal = movie.processingStatus === 'ready_original_only' || Boolean(movie.isOriginalPlayable);
    const isInstantPlay = Boolean(movie.isInstantPlayReady) || movie.processingStatus === 'playable';

    if (!isReadyAdaptive && !isReadyOriginal && !isInstantPlay) {
      toast.error('Only ready and playable movies can be added to the pre-show.', { icon: '⏳' });
      return;
    }

    const existingIndex = selectedItems.findIndex((i) => i.movieId === movie.id);
    if (existingIndex !== -1) {
      // Remove item
      setSelectedItems((prev) => prev.filter((i) => i.movieId !== movie.id));
    } else {
      // Add item
      const newItem: ScreeningItem = {
        id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        movieId: movie.id,
        movieName: movie.title,
        duration: movie.duration,
        posterUrl: movie.posterUrl,
        sourceType: (movie.sourceType as any) || 'upload',
        manifestUrl: isReadyAdaptive ? movie.manifestUrl : undefined,
        videoUrl: movie.playableUrl || movie.videoUrl,
        subtitles: movie.subtitles || [],
        audioTracks: movie.audioTracks || [],
        isMainMovie: selectedItems.length === 0, // default first selected to main, or will adjust
      };
      setSelectedItems((prev) => [...prev, newItem]);
    }
  };

  const handleRemoveItem = (id: string) => {
    setSelectedItems((prev) => {
      const updated = prev.filter((i) => i.id !== id);
      // If we removed the main movie and other items remain, make the last one main
      if (updated.length > 0 && !updated.some((i) => i.isMainMovie)) {
        updated[updated.length - 1].isMainMovie = true;
      }
      return updated;
    });
  };

  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    setSelectedItems((prev) => ScreeningController.reorderItems(prev, index, index - 1));
  };

  const handleMoveDown = (index: number) => {
    if (index >= selectedItems.length - 1) return;
    setSelectedItems((prev) => ScreeningController.reorderItems(prev, index, index + 1));
  };

  const handleSetMainMovie = (id: string) => {
    setSelectedItems((prev) => ScreeningController.setMainMovie(prev, id));
  };

  // Drag and Drop handlers
  const handleDragStart = (index: number) => {
    setDraggedIndex(index);
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;
    setSelectedItems((prev) => ScreeningController.reorderItems(prev, draggedIndex, index));
    setDraggedIndex(index);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
  };

  const warning = ScreeningController.checkMainMoviePlacementWarning(selectedItems);
  const totalDurationSec = ScreeningController.calculateTotalDuration(selectedItems);
  const formattedTotalRuntime = ScreeningController.formatTotalRuntime(totalDurationSec);

  const filteredLibrary = library.filter((m) =>
    m.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleStart = () => {
    if (selectedItems.length === 0) {
      toast.error('Please select at least one movie for your pre-show.');
      return;
    }
    // Ensure at least one item is marked main movie (default to last if none)
    let finalItems = [...selectedItems];
    if (!finalItems.some((i) => i.isMainMovie)) {
      finalItems[finalItems.length - 1].isMainMovie = true;
    }
    onStartScreening(finalItems, screeningName.trim() || 'Cinema Pre-Show');
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/85 backdrop-blur-md"
          />

          {/* Modal Card */}
          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 20 }}
            className="relative w-full max-w-4xl max-h-[90vh] bg-burgundy-950/95 border border-maroon-700/50 rounded-3xl shadow-2xl overflow-hidden flex flex-col z-10"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-burgundy-900/60 bg-burgundy-950">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-pink-600 to-purple-600 flex items-center justify-center shadow-lg shadow-pink-600/30">
                  <Film className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black text-white tracking-wide">
                    CREATE PRE-SHOW SCREENING
                  </h2>
                  <p className="text-xs text-lavender-300">
                    Sequence trailers, teasers & your main movie into an automatic cinema queue
                  </p>
                </div>
              </div>
              <button
                id="close-pre-show-modal-btn"
                onClick={onClose}
                className="p-2 text-lavender-400 hover:text-white hover:bg-burgundy-900/60 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content Layout: 2 Columns on Desktop */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Library Selector (5 cols) */}
              <div className="lg:col-span-5 flex flex-col space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-lavender-200 uppercase tracking-wider">
                    1. Select from Library
                  </h3>
                  <span className="text-[11px] text-lavender-400">
                    {selectedItems.length} selected
                  </span>
                </div>

                {/* Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-lavender-400/40 w-4 h-4" />
                  <input
                    type="text"
                    placeholder="Search library..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 bg-burgundy-900/40 border border-burgundy-800/60 rounded-xl text-xs text-white placeholder-lavender-400/40 focus:outline-none focus:border-pink-500/60"
                  />
                </div>

                {/* Movie List */}
                <div className="flex-1 max-h-72 lg:max-h-96 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                  {loading ? (
                    <div className="text-center py-8 text-xs text-lavender-400">Loading library...</div>
                  ) : filteredLibrary.length === 0 ? (
                    <div className="text-center py-8 text-xs text-lavender-400/60">
                      No movies found in library.
                    </div>
                  ) : (
                    filteredLibrary.map((movie) => {
                      const isSelected = selectedItems.some((i) => i.movieId === movie.id);
                      const isReadyAdaptive = movie.processingStatus === 'ready_adaptive' && !!movie.manifestUrl;
                      const isReadyOriginal = movie.processingStatus === 'ready_original_only' || Boolean(movie.isOriginalPlayable);
                      const isInstantPlay = Boolean(movie.isInstantPlayReady) || movie.processingStatus === 'playable';
                      const isReady = isReadyAdaptive || isReadyOriginal || isInstantPlay;

                      return (
                        <div
                          key={movie.id}
                          id={`select-screening-${movie.id}`}
                          onClick={() => handleToggleMovieSelection(movie)}
                          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer ${
                            !isReady
                              ? 'opacity-40 bg-black/20 border-white/5 cursor-not-allowed'
                              : isSelected
                              ? 'bg-gradient-to-r from-maroon-900/60 to-purple-950/60 border-pink-500/60 shadow-md'
                              : 'bg-burgundy-900/30 border-burgundy-800/40 hover:border-burgundy-700 hover:bg-burgundy-800/40'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-10 rounded-lg bg-burgundy-950 border border-burgundy-800/60 flex items-center justify-center shrink-0 overflow-hidden">
                              {movie.posterUrl ? (
                                <img src={movie.posterUrl} alt="" className="w-full h-full object-cover" />
                              ) : (
                                <Film className="w-3.5 h-3.5 text-lavender-400/40" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">{movie.title}</p>
                              <div className="flex items-center gap-2 text-[10px] text-lavender-300/80">
                                <span>{formatDuration(movie.duration)}</span>
                                {movie.processingStatus && (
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
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 ml-2">
                            {isSelected ? (
                              <div className="w-5 h-5 rounded-full bg-pink-500 text-white flex items-center justify-center">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </div>
                            ) : (
                              <div className="w-5 h-5 rounded-full border border-lavender-400/40 flex items-center justify-center hover:border-white">
                                <Plus className="w-3 h-3 text-lavender-400" />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Column: Pre-Show Order & Configuration (7 cols) */}
              <div className="lg:col-span-7 flex flex-col space-y-4">
                {/* Screening Title & Info */}
                <div className="flex items-center gap-3">
                  <div className="flex-1">
                    <label className="block text-[11px] font-bold text-lavender-300 uppercase tracking-wider mb-1">
                      Screening Title
                    </label>
                    <input
                      type="text"
                      id="screening-title-input"
                      value={screeningName}
                      onChange={(e) => setScreeningName(e.target.value)}
                      placeholder="e.g. Saturday Night Premiere"
                      className="w-full px-3 py-1.5 bg-burgundy-900/40 border border-burgundy-800/60 rounded-xl text-xs text-white placeholder-lavender-400/40 focus:outline-none focus:border-pink-500/60"
                    />
                  </div>
                  <div className="shrink-0 pt-4">
                    <span className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-burgundy-900/50 border border-burgundy-800 text-xs font-bold text-pink-300">
                      <Clock className="w-3.5 h-3.5" />
                      {formattedTotalRuntime}
                    </span>
                  </div>
                </div>

                {/* Queue Reorder Section */}
                <div className="flex-1 flex flex-col space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-lavender-200 uppercase tracking-wider">
                      2. Pre-Show Sequence & Order
                    </h3>
                    {selectedItems.length > 0 && (
                      <button
                        onClick={() => setSelectedItems([])}
                        className="text-[11px] text-lavender-400/60 hover:text-rose-400 cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  {selectedItems.length === 0 ? (
                    <div className="flex-1 min-h-[180px] rounded-2xl border-2 border-dashed border-burgundy-900/60 bg-burgundy-950/40 flex flex-col items-center justify-center p-6 text-center">
                      <Film className="w-8 h-8 text-lavender-400/30 mb-2" />
                      <p className="text-xs font-semibold text-lavender-300 mb-1">Queue is empty</p>
                      <p className="text-[11px] text-lavender-400/60 max-w-xs">
                        Select trailers, teasers, or clips from the library on the left to sequence your pre-show.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 lg:max-h-80 overflow-y-auto pr-1 custom-scrollbar">
                      {selectedItems.map((item, idx) => (
                        <div
                          key={item.id}
                          id={`queue-item-${item.id}`}
                          draggable
                          onDragStart={() => handleDragStart(idx)}
                          onDragOver={(e) => handleDragOver(e, idx)}
                          onDragEnd={handleDragEnd}
                          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all bg-burgundy-900/40 ${
                            item.isMainMovie
                              ? 'border-amber-500/70 bg-gradient-to-r from-amber-950/30 to-burgundy-900/40'
                              : 'border-burgundy-800/60'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-lavender-400/40 cursor-grab active:cursor-grabbing shrink-0">
                              <GripVertical className="w-4 h-4" />
                            </span>
                            <span className="w-5 h-5 rounded-full bg-burgundy-950 border border-burgundy-800 text-[11px] font-black text-lavender-300 flex items-center justify-center shrink-0">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-bold text-white truncate max-w-[160px] sm:max-w-[220px]">
                                  {item.movieName}
                                </p>
                                {item.isMainMovie && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-[9px] font-bold text-amber-300 uppercase tracking-wider shrink-0 flex items-center gap-0.5">
                                    <Star className="w-2.5 h-2.5 fill-amber-300 text-amber-300" />
                                    Main Movie
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-lavender-400/80">
                                {formatDuration(item.duration)} • {idx < (selectedItems.findIndex(i => i.isMainMovie) >= 0 ? selectedItems.findIndex(i => i.isMainMovie) : selectedItems.length - 1) ? 'Pre-Show Item' : 'Feature Presentation'}
                              </p>
                            </div>
                          </div>

                          {/* Item Controls */}
                          <div className="flex items-center gap-1 shrink-0 ml-2">
                            {/* Make Main Movie Button */}
                            {!item.isMainMovie && (
                              <button
                                id={`set-main-${item.id}`}
                                onClick={() => handleSetMainMovie(item.id)}
                                title="Set as Main Movie"
                                className="px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-950/40 border border-amber-800/40 text-amber-300 hover:bg-amber-900/60 transition-colors cursor-pointer"
                              >
                                Set Main
                              </button>
                            )}

                            {/* Move Up */}
                            <button
                              id={`move-up-${item.id}`}
                              disabled={idx === 0}
                              onClick={() => handleMoveUp(idx)}
                              className="p-1 rounded-lg text-lavender-400 hover:text-white hover:bg-burgundy-800 disabled:opacity-20 cursor-pointer"
                              title="Move Up"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>

                            {/* Move Down */}
                            <button
                              id={`move-down-${item.id}`}
                              disabled={idx === selectedItems.length - 1}
                              onClick={() => handleMoveDown(idx)}
                              className="p-1 rounded-lg text-lavender-400 hover:text-white hover:bg-burgundy-800 disabled:opacity-20 cursor-pointer"
                              title="Move Down"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>

                            {/* Remove */}
                            <button
                              id={`remove-item-${item.id}`}
                              onClick={() => handleRemoveItem(item.id)}
                              className="p-1 rounded-lg text-rose-400/60 hover:text-rose-400 hover:bg-rose-950/40 cursor-pointer"
                              title="Remove from queue"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Non-blocking Warning if items appear after main movie */}
                  {warning && (
                    <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-950/30 border border-amber-800/40 text-amber-300 text-xs">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{warning}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between px-6 py-4 border-t border-burgundy-900/60 bg-burgundy-950">
              <div className="text-xs text-lavender-400">
                {selectedItems.length > 0 && (
                  <span>
                    Queue: <strong className="text-white">{selectedItems.length} videos</strong> ({formattedTotalRuntime})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-lavender-300 hover:text-white hover:bg-burgundy-900/50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  id="start-screening-btn"
                  type="button"
                  disabled={selectedItems.length === 0}
                  onClick={handleStart}
                  className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white text-xs font-bold shadow-lg shadow-pink-600/30 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>START SCREENING</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
