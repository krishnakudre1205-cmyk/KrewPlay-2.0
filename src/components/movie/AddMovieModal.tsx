import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Upload, Link as LinkIcon, HardDrive, Film, Play, Sparkles } from 'lucide-react';
import { MovieSourceType } from '../../types';
import { RemoteUrlSource } from '../../streaming/sources/RemoteUrlSource';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';

interface AddMovieModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AddMovieModal: React.FC<AddMovieModalProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<MovieSourceType>('upload');

  // Form States
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [pastedUrl, setPastedUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  if (!isOpen) return null;

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      if (!title) {
        setTitle(file.name.replace(/\.[^/.]+$/, ''));
      }
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !title.trim()) {
      toast.error('Please select a video file and enter a title');
      return;
    }

    const formData = new FormData();
    formData.append('video', selectedFile);
    formData.append('title', title.trim());
    formData.append('description', description);

    setUploading(true);
    setUploadProgress(0);

    try {
      await apiClient.post('/movies/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total) {
            setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
          }
        },
      });

      toast.success('Movie uploaded! Background ABR processing queued.', { icon: '🎉' });
      onClose();
      navigate('/host');
    } catch (err: any) {
      toast.error('Upload failed: ' + (err.response?.data?.message || err.message));
    } finally {
      setUploading(false);
    }
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = pastedUrl.trim();
    if (!RemoteUrlSource.validateUrlSyntax(url)) {
      toast.error('Invalid URL. Must begin with http:// or https://');
      return;
    }

    const source = MovieSourceFactory.create({
      id: 'url_' + Math.random().toString(36).substring(2, 8),
      type: 'url',
      title: title.trim() || 'Pasted Media Stream',
      videoUrl: url,
    });
    await source.prepare();

    toast.success('Remote URL validated! Creating watch room...', { icon: '🔗' });
    onClose();

    const devCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    navigate(`/room/${devCode}`);
  };

  const handleLocalFileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      toast.error('Please select a local video file');
      return;
    }

    const source = MovieSourceFactory.create({
      id: 'local_' + Math.random().toString(36).substring(2, 8),
      type: 'local',
      title: title.trim() || selectedFile.name,
      localFile: selectedFile,
    });

    const objectUrl = source.getOriginalUrl();
    localStorage.setItem('temp_local_url', objectUrl);

    toast.success('Local file loaded! Playing immediately (0s delay)', { icon: '💻' });
    onClose();

    const devCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    navigate(`/room/${devCode}`);
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="relative w-full max-w-xl rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 shadow-2xl text-slate-100 space-y-6">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Modal Header */}
        <div className="space-y-1 text-center sm:text-left">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 text-xs font-bold uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Multi-Source Movie Ingestion</span>
          </div>
          <h2 className="text-2xl font-extrabold text-white">Add Movie</h2>
          <p className="text-xs text-slate-400">Choose how you want to add a movie to KrewPlay</p>
        </div>

        {/* Source Selector Tabs */}
        <div className="grid grid-cols-3 bg-slate-950 p-1.5 rounded-2xl border border-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`py-2.5 rounded-xl text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'upload' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Upload className="w-4 h-4" />
            <span>Upload</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('url')}
            className={`py-2.5 rounded-xl text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'url' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
            }`}
          >
            <LinkIcon className="w-4 h-4" />
            <span>Paste URL</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('local')}
            className={`py-2.5 rounded-xl text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'local' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
            }`}
          >
            <HardDrive className="w-4 h-4" />
            <span>Play Local File</span>
          </button>
        </div>

        {/* TAB 1: UPLOAD MOVIE */}
        {activeTab === 'upload' && (
          <form onSubmit={handleUploadSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Movie Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Avatar (2009)"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm font-medium focus:outline-none focus:border-indigo-500"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Description</label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. Sci-Fi Blockbuster"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm font-medium focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="relative border-2 border-dashed border-slate-800 hover:border-indigo-500/50 rounded-2xl p-6 text-center bg-slate-950/50 transition-all">
              <input
                type="file"
                accept="video/mp4,video/webm,video/mkv"
                onChange={handleFileSelect}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <div className="flex flex-col items-center gap-2 pointer-events-none">
                <Film className="w-8 h-8 text-indigo-400" />
                {selectedFile ? (
                  <p className="font-bold text-white text-sm">{selectedFile.name}</p>
                ) : (
                  <p className="font-bold text-slate-300 text-sm">Select Video File to Upload</p>
                )}
              </div>
            </div>

            {uploading && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-400 font-bold">
                  <span>Uploading to KrewPlay...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden border border-slate-800">
                  <div className="bg-indigo-500 h-full rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-sm shadow-md transition-all cursor-pointer"
            >
              {uploading ? 'Uploading Video...' : 'Upload Movie to Library'}
            </button>
          </form>
        )}

        {/* TAB 2: PASTE VIDEO URL */}
        {activeTab === 'url' && (
          <form onSubmit={handleUrlSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Direct Video Stream URL</label>
              <input
                type="url"
                value={pastedUrl}
                onChange={(e) => setPastedUrl(e.target.value)}
                placeholder="https://example.com/stream/movie.mp4"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm font-medium focus:outline-none focus:border-indigo-500 font-mono"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Title (Optional)</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Custom Stream Title"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm font-medium focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400 space-y-1">
              <span className="font-bold text-slate-300">HTTP Range & CORS Notice:</span>
              <p>Ensure the remote URL supports CORS headers and HTTP 206 Range requests for smooth seeking.</p>
            </div>

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Watch Room from URL</span>
            </button>
          </form>
        )}

        {/* TAB 3: PLAY LOCAL FILE */}
        {activeTab === 'local' && (
          <form onSubmit={handleLocalFileSubmit} className="space-y-4">
            <div className="relative border-2 border-dashed border-slate-800 hover:border-indigo-500/50 rounded-2xl p-6 text-center bg-slate-950/50 transition-all">
              <input
                type="file"
                accept="video/mp4,video/webm,video/mkv"
                onChange={handleFileSelect}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <div className="flex flex-col items-center gap-2 pointer-events-none">
                <HardDrive className="w-8 h-8 text-cyan-400" />
                {selectedFile ? (
                  <div>
                    <p className="font-bold text-white text-sm">{selectedFile.name}</p>
                    <p className="text-xs text-slate-500">{(selectedFile.size / (1024 * 1024)).toFixed(1)} MB</p>
                  </div>
                ) : (
                  <div>
                    <p className="font-bold text-slate-300 text-sm">Select Local Video File on Your Device</p>
                    <p className="text-xs text-slate-500">Instant 0s delay playback. No server upload.</p>
                  </div>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-xs text-cyan-300 space-y-1">
              <span className="font-bold">Instant Local Playback Mode:</span>
              <p>Plays immediately using browser-native local media decoding. Progressive background ABR will prepare lower resolutions automatically.</p>
            </div>

            <button
              type="submit"
              disabled={!selectedFile}
              className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Play Local File Immediately</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
