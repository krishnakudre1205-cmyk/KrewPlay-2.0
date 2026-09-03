import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload, Film, Trash2, Play, HardDrive, RefreshCw, Plus } from 'lucide-react';
import { MainLayout } from '../../components/layout/MainLayout';
import { AddMovieModal } from '../../components/movie/AddMovieModal';
import { ProcessingStatusBadge } from '../../components/movie/ProcessingStatusBadge';
import { MovieSourceConfig } from '../../types';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';

export default function Host() {
  const navigate = useNavigate();
  const [movies, setMovies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  // Form State
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const fetchLibrary = async () => {
    try {
      const res = await apiClient.get('/movies');
      setMovies(res.data || []);
    } catch {
      setMovies([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLibrary();
  }, []);

  // Polling mechanism for active transcoding jobs
  useEffect(() => {
    const hasActiveJobs = movies.some(
      (m) => m.processingStatus === 'uploaded' || m.processingStatus === 'processing'
    );

    if (!hasActiveJobs) return;

    const interval = setInterval(async () => {
      try {
        const res = await apiClient.get('/movies');
        const updatedList = res.data || [];
        setMovies(updatedList);

        // Stop polling if all jobs reached terminal status
        const stillActive = updatedList.some(
          (m: any) => m.processingStatus === 'uploaded' || m.processingStatus === 'processing'
        );
        if (!stillActive) {
          clearInterval(interval);
        }
      } catch {
        // network polling error fallback
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [movies]);

  const handleSourceSelected = (config: MovieSourceConfig) => {
    const roomCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    toast.success(`Created Room for ${config.title}! Code: ${roomCode}`, { icon: '🎬' });
    navigate(`/room/${roomCode}`);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      if (!title) {
        // Auto fill title from filename without extension
        const cleanName = file.name.replace(/\.[^/.]+$/, '');
        setTitle(cleanName);
      }
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !title) {
      toast.error('Please select a video file and enter a title');
      return;
    }

    const formData = new FormData();
    formData.append('video', selectedFile);
    formData.append('title', title);
    formData.append('description', description);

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

      toast.success('Movie uploaded successfully! Video processing queued.', { icon: '🎉' });
      setSelectedFile(null);
      setTitle('');
      setDescription('');
      fetchLibrary();
    } catch (err: any) {
      toast.error('Upload failed: ' + (err.response?.data?.message || err.message));
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this movie from your library?')) return;
    try {
      await apiClient.delete(`/movies/${id}`);
      toast.success('Movie deleted');
      setMovies((prev) => prev.filter((m) => m.id !== id));
    } catch (err: any) {
      toast.error('Failed to delete movie');
    }
  };

  const handleCreateRoomWithMovie = async (movie: any) => {
    const userSession = localStorage.getItem('user');
    const user = userSession ? JSON.parse(userSession) : { username: 'Host' };

    try {
      const res = await apiClient.post('/rooms', {
        hostName: user.username,
        movieId: movie.id,
        movieName: movie.title,
      });
      navigate(`/room/${res.data.code}`);
    } catch {
      const devCode = Math.random().toString(36).substring(2, 8).toUpperCase();
      navigate(`/room/${devCode}`);
    }
  };

  return (
    <MainLayout>
      <div className="max-w-7xl mx-auto px-4 py-8 md:px-8 space-y-10 select-none">
        {/* Header Title */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-6">
          <div>
            <h1 className="text-3xl font-extrabold text-white tracking-tight">My Movie Library</h1>
            <p className="text-slate-400 text-sm mt-1">Manage your video catalog, upload files, and trigger ABR processing</p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>+ ADD MOVIE</span>
            </button>

            <div className="hidden sm:flex items-center gap-3 bg-slate-900 border border-slate-800 rounded-2xl px-4 py-2 text-xs font-semibold text-slate-300">
              <HardDrive className="w-4 h-4 text-indigo-400" />
              <span>Storage Driver: <strong className="text-white">Local / S3 Free Tier</strong></span>
            </div>
          </div>
        </div>

        {/* Upload Form */}
        <div className="rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 space-y-6 shadow-xl">
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Upload className="w-5 h-5 text-indigo-400" />
            <span>Upload New Video File</span>
          </h2>

          <form onSubmit={handleUpload} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Movie Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Interstellar (2014)"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 text-sm font-medium"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Description / Genre</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Sci-Fi Masterpiece"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 text-sm font-medium"
                />
              </div>
            </div>

            {/* Drag & Drop File Zone */}
            <div className="relative border-2 border-dashed border-slate-800 hover:border-indigo-500/50 rounded-2xl p-6 text-center bg-slate-950/50 transition-all">
              <input
                type="file"
                accept="video/mp4,video/webm,video/mkv"
                onChange={handleFileChange}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <div className="flex flex-col items-center gap-2 pointer-events-none">
                <Film className="w-8 h-8 text-indigo-400" />
                {selectedFile ? (
                  <div>
                    <p className="font-bold text-white text-sm">{selectedFile.name}</p>
                    <p className="text-xs text-slate-500">{(selectedFile.size / (1024 * 1024)).toFixed(1)} MB</p>
                  </div>
                ) : (
                  <div>
                    <p className="font-bold text-slate-300 text-sm">Click or Drag & Drop Video File Here</p>
                    <p className="text-xs text-slate-500">Supports MP4, WebM, MKV</p>
                  </div>
                )}
              </div>
            </div>

            {/* Upload Progress Meter */}
            {uploading && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-semibold text-slate-400">
                  <span>Uploading to Storage...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden border border-slate-800">
                  <div
                    className="bg-gradient-to-r from-indigo-500 to-cyan-400 h-full transition-all duration-300 rounded-full"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full sm:w-auto px-8 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all cursor-pointer"
            >
              {uploading ? 'Uploading Video...' : 'Upload Video & Generate Renditions'}
            </button>
          </form>
        </div>

        {/* Library Table / List */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-white">Your Video Catalog</h2>
            <button
              onClick={fetchLibrary}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition-colors"
              title="Refresh Library"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="p-8 text-center text-slate-500">Loading library catalog...</div>
          ) : movies.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {movies.map((movie) => (
                <div
                  key={movie.id}
                  className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4 flex flex-col justify-between hover:border-slate-700 transition-all"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-white text-base truncate">{movie.title}</h3>
                      <ProcessingStatusBadge
                        status={movie.processingStatus}
                        progress={movie.processingProgress}
                      />
                    </div>
                    <p className="text-xs text-slate-400 line-clamp-2">{movie.description || 'No description provided.'}</p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                    <button
                      onClick={() => handleCreateRoomWithMovie(movie)}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white font-bold text-xs border border-indigo-500/30 transition-all cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Host Room</span>
                    </button>

                    <button
                      onClick={() => handleDelete(movie.id)}
                      className="p-2 rounded-xl bg-slate-950 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 border border-slate-800 transition-colors"
                      title="Delete Movie"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-8 text-center rounded-2xl bg-slate-900/40 border border-slate-800 text-slate-500 text-sm">
              Your library is empty. Upload your first video file above.
            </div>
          )}
        </div>
      </div>

      {/* Add Movie Modal */}
      <AddMovieModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSelectSource={handleSourceSelected}
      />
    </MainLayout>
  );
}
