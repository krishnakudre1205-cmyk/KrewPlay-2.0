import React, { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Trash2, Loader2, Film, X } from 'lucide-react';

interface MovieToDelete {
  id: string;
  title: string;
  thumbnailUrl?: string;
  fileSize?: number;
}

interface DeleteMovieModalProps {
  isOpen: boolean;
  movie: MovieToDelete | null;
  onClose: () => void;
  onConfirm: (movieId: string) => Promise<void>;
  isDeleting: boolean;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

export const DeleteMovieModal: React.FC<DeleteMovieModalProps> = ({
  isOpen,
  movie,
  onClose,
  onConfirm,
  isDeleting,
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && !isDeleting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDeleting, onClose]);

  if (!isOpen || !movie) return null;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md select-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-movie-title"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isDeleting) {
            onClose();
          }
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="relative w-full max-w-md rounded-3xl bg-burgundy-950/95 border border-burgundy-800/60 p-6 sm:p-7 shadow-2xl shadow-black/80 text-lavender-100 space-y-5"
        >
          {/* Header */}
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-950/70 border border-red-800/50 flex items-center justify-center text-red-400 shadow-inner">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2
                  id="delete-movie-title"
                  className="text-lg font-bold text-white tracking-tight"
                >
                  Delete Movie?
                </h2>
                <p className="text-xs text-lavender-400/60">Permanent storage removal</p>
              </div>
            </div>

            <button
              onClick={onClose}
              disabled={isDeleting}
              className="p-2 rounded-xl text-lavender-400/60 hover:text-white hover:bg-burgundy-900/40 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Close dialog"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Movie Target Card */}
          <div className="p-3.5 rounded-2xl bg-burgundy-900/40 border border-burgundy-800/40 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-burgundy-900/80 border border-burgundy-800/60 flex items-center justify-center shrink-0 text-maroon-400">
              <Film className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white truncate" title={movie.title}>
                {movie.title}
              </p>
              {movie.fileSize !== undefined && movie.fileSize > 0 && (
                <p className="text-[10px] text-lavender-400/60 mt-0.5">
                  {formatBytes(movie.fileSize)}
                </p>
              )}
            </div>
          </div>

          {/* Warning Body */}
          <div className="p-3.5 rounded-2xl bg-red-950/30 border border-red-900/40 text-xs text-red-200/90 leading-relaxed">
            This will permanently remove the movie from your KrewPlay library and cloud storage. This action cannot be undone.
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3 pt-2">
            <button
              type="button"
              disabled={isDeleting}
              onClick={onClose}
              className="flex-1 py-2.5 px-4 rounded-xl bg-burgundy-900/50 hover:bg-burgundy-800/60 text-lavender-200 text-xs font-semibold border border-burgundy-800/40 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Cancel
            </button>

            <button
              type="button"
              disabled={isDeleting}
              onClick={() => onConfirm(movie.id)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-lg shadow-red-950/60 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 disabled:scale-100 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Deleting...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Permanently</span>
                </>
              )}
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
