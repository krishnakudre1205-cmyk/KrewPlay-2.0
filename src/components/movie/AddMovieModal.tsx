import React, { useState, useEffect } from 'react';
import { X, Upload, Link as LinkIcon, HardDrive, Film, Play, CheckCircle2, AlertCircle } from 'lucide-react';
import { RemoteUrlSource } from '../../streaming/sources/RemoteUrlSource';
import { parseYouTubeUrl } from '../../streaming/youtube/youtubeUrl';
import { MovieSourceConfig } from '../../types';
import { apiClient } from '../../services/api';
import { toast } from 'react-hot-toast';
import { DEFAULT_MAX_UPLOAD_SIZE_BYTES } from '../../config/api';

interface AddMovieModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSource: (config: MovieSourceConfig) => void;
  onUploadFile?: (file: File, title: string, description: string) => Promise<void>;
}

export const AddMovieModal: React.FC<AddMovieModalProps> = ({
  isOpen,
  onClose,
  onSelectSource,
  onUploadFile,
}) => {
  const [activeTab, setActiveTab] = useState<'upload' | 'url' | 'local'>('upload');
  const [maxUploadBytes, setMaxUploadBytes] = useState<number>(DEFAULT_MAX_UPLOAD_SIZE_BYTES);
  const [maxUploadLabel, setMaxUploadLabel] = useState<string>('10 GB');
  const [uploadProgress, setUploadProgress] = useState(0);

  useEffect(() => {
    if (isOpen) {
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
        .catch(() => {});
    }
  }, [isOpen]);

  // Register Android back button handler to close modal first
  useEffect(() => {
    if (isOpen) {
      (window as any).__krewplayCloseModal = () => {
        onClose();
        return true;
      };
      return () => {
        delete (window as any).__krewplayCloseModal;
      };
    }
  }, [isOpen, onClose]);

  // Upload Tab State
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [subtitleFiles, setSubtitleFiles] = useState<File[]>([]);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  // URL Tab State
  const [urlInput, setUrlInput] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [isCheckingUrl, setIsCheckingUrl] = useState(false);

  // Local File Tab State
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localTitle, setLocalTitle] = useState('');

  if (!isOpen) return null;

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploading) return; // Prevent duplicate uploads

    if (!uploadFile || !uploadTitle) {
      toast.error('Please select a video file and enter a title');
      return;
    }

    if (uploadFile.size > maxUploadBytes) {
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
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);

    try {
      if (onUploadFile) {
        await onUploadFile(uploadFile, uploadTitle, uploadDesc);
      } else {
        const formData = new FormData();
        formData.append('video', uploadFile);
        formData.append('title', uploadTitle);
        formData.append('description', uploadDesc);
        subtitleFiles.forEach((file) => {
          formData.append('subtitles', file);
        });

        const res = await apiClient.post('/movies/upload', formData, {
          onUploadProgress: (progressEvent) => {
            if (progressEvent.total) {
              const percent = Math.round((progressEvent.loaded * 100) / progressEvent.total);
              setUploadProgress(percent);
            }
          },
        });

        const createdMovie = res.data;
        toast.success(`Uploaded "${createdMovie.title}"! Transcoding job queued.`, { icon: '⚙️' });

        onSelectSource({
          id: createdMovie.id,
          title: createdMovie.title,
          sourceType: 'upload',
          sourceUrl: createdMovie.videoUrl,
          manifestUrl: createdMovie.manifestUrl,
          processingStatus: createdMovie.processingStatus || 'uploaded',
          subtitles: createdMovie.subtitles || [],
        });
      }
      onClose();
    } catch (err: any) {
      toast.error('Upload failed: ' + (err.response?.data?.message || err.response?.data?.error || err.message));
    } finally {
      setIsUploading(false);
    }
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = urlInput.trim();
    if (!cleanUrl) {
      toast.error('Please enter a video URL');
      return;
    }

    const ytInfo = parseYouTubeUrl(cleanUrl);
    if (ytInfo) {
      const id = 'yt_' + ytInfo.videoId;
      const title = urlTitle.trim() || `YouTube Video (${ytInfo.videoId})`;

      onSelectSource({
        id,
        title,
        sourceType: 'youtube',
        provider: 'youtube',
        videoId: ytInfo.videoId,
        originalUrl: cleanUrl,
        sourceUrl: cleanUrl,
      });

      toast.success('YouTube video added!', { icon: '▶️' });
      onClose();
      return;
    }

    setIsCheckingUrl(true);
    const check = await RemoteUrlSource.checkCorsAndFormat(cleanUrl);
    setIsCheckingUrl(false);

    if (!check.ok) {
      toast.error(check.message || 'URL validation failed', { icon: '⚠️' });
      return;
    }

    const id = 'url_' + Math.random().toString(36).substring(2, 8);
    const title = urlTitle.trim() || 'Remote Video Stream';

    onSelectSource({
      id,
      title,
      sourceType: 'url',
      sourceUrl: cleanUrl,
    });

    toast.success('Remote URL source added!', { icon: '🔗' });
    onClose();
  };

  const handleLocalSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!localFile) {
      toast.error('Please select a local video file');
      return;
    }

    const id = 'local_' + Math.random().toString(36).substring(2, 8);
    const title = localTitle.trim() || localFile.name.replace(/\.[^/.]+$/, '');

    onSelectSource({
      id,
      title,
      sourceType: 'local',
      localFile,
    });

    toast.success('Instant local file playback initialized!', { icon: '💻' });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="relative w-full max-w-xl rounded-3xl bg-slate-900 border border-slate-800 p-6 md:p-8 shadow-2xl text-slate-100 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2">
              <Film className="w-6 h-6 text-indigo-400" />
              <span>Add Movie to Watch</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">Select your preferred movie source mode</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Source Mode Tab Navigation */}
        <div className="flex bg-slate-950 p-1.5 rounded-2xl border border-slate-800 gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'upload'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Movie</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('url')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'url'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5 text-cyan-400" />
            <span>Paste Video URL</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('local')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'local'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
            <span>Play Local File</span>
          </button>
        </div>

        {/* Tab 1: Upload Movie */}
        {activeTab === 'upload' && (
          <form onSubmit={handleUploadSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Movie Title</label>
              <input
                type="text"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="e.g. Inception (2010)"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Description (Optional)</label>
              <input
                type="text"
                value={uploadDesc}
                onChange={(e) => setUploadDesc(e.target.value)}
                placeholder="e.g. Sci-Fi Masterpiece"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Select Video File</label>
              <input
                type="file"
                accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.avi,.wmv,.flv,.m4v,.ts,.mpeg,.mpg,.3gp,.ogv,.mp3,.aac,.m4a,.wav,.flac,.ogg,.opus,.wma,.alac,.web3mp"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    const f = e.target.files[0];
                    if (f.size > maxUploadBytes) {
                      const fileSizeFormatted =
                        f.size >= 1024 * 1024 * 1024
                          ? (f.size / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
                          : (f.size / (1024 * 1024)).toFixed(1) + ' MB';
                      toast.error(
                        `Movie is too large (${fileSizeFormatted}). Maximum allowed size is ${maxUploadLabel}.`,
                        { icon: '⚠️', duration: 5000 }
                      );
                      e.target.value = '';
                      setUploadFile(null);
                      return;
                    }
                    setUploadFile(f);
                    if (!uploadTitle) setUploadTitle(f.name.replace(/\.[^/.]+$/, ''));
                  }
                }}
                className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 text-sm file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:text-white file:font-semibold file:text-xs hover:file:bg-indigo-500"
                required
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Supported formats up to {maxUploadLabel} • Transcoded to multi-bitrate DASH
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Optional Subtitles (.vtt)</label>
              <input
                type="file"
                accept=".vtt"
                multiple
                onChange={(e) => {
                  if (e.target.files) {
                    setSubtitleFiles(Array.from(e.target.files));
                  }
                }}
                className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 text-sm file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-slate-800 file:text-white file:font-semibold file:text-xs hover:file:bg-slate-700"
              />
            </div>

            {isUploading && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>{uploadProgress >= 100 ? 'Finalizing on server...' : 'Uploading...'}</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isUploading || !uploadFile}
              className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>
                {isUploading
                  ? uploadProgress >= 100
                    ? 'Finalizing on server...'
                    : `Uploading (${uploadProgress}%)`
                  : 'Upload Video to Library'}
              </span>
            </button>
          </form>
        )}

        {/* Tab 2: Paste Video URL */}
        {activeTab === 'url' && (
          <form onSubmit={handleUrlSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Direct Video Stream URL</label>
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/stream/movie.mp4"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Title / Label (Optional)</label>
              <input
                type="text"
                value={urlTitle}
                onChange={(e) => setUrlTitle(e.target.value)}
                placeholder="e.g. Remote Stream"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 text-xs text-slate-400 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <span>Must be a direct HTTP/HTTPS video URL allowing browser access (CORS).</span>
            </div>

            <button
              type="submit"
              disabled={isCheckingUrl || !urlInput.trim()}
              className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-indigo-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <LinkIcon className="w-4 h-4" />
              <span>{isCheckingUrl ? 'Validating URL Access...' : 'Use Remote Video URL'}</span>
            </button>
          </form>
        )}

        {/* Tab 3: Play Local File */}
        {activeTab === 'local' && (
          <form onSubmit={handleLocalSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Select Local File on Device</label>
              <input
                type="file"
                accept="video/*,audio/*,.mp4,.mkv,.webm,.mov,.avi,.wmv,.flv,.m4v,.ts,.mpeg,.mpg,.3gp,.ogv,.mp3,.aac,.m4a,.wav,.flac,.ogg,.opus,.wma,.alac,.web3mp"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    const f = e.target.files[0];
                    setLocalFile(f);
                    if (!localTitle) setLocalTitle(f.name.replace(/\.[^/.]+$/, ''));
                  }
                }}
                className="w-full px-4 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 text-sm file:mr-4 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:text-white file:font-semibold file:text-xs hover:file:bg-emerald-500"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-400">Movie Title</label>
              <input
                type="text"
                value={localTitle}
                onChange={(e) => setLocalTitle(e.target.value)}
                placeholder="Title"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Instant Playback (0s delay). Zero server upload, zero cloud storage cost.</span>
            </div>

            <button
              type="submit"
              disabled={!localFile}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-emerald-600/30 transition-all cursor-pointer flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Instant Local Playback</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
