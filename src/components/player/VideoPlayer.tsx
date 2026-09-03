import React, { useEffect, useRef, useState } from 'react';
import { IMovieSource } from '../../streaming/sources/MovieSource';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';
import { LocalFileSource } from '../../streaming/sources/LocalFileSource';
import { DashPlaybackAdapter } from '../../streaming/dash/DashPlaybackAdapter';
import { LocalMsePlayer } from '../../streaming/local/LocalMsePlayer';
import { AbrController } from '../../streaming/AbrController';

interface VideoPlayerProps {
  source: IMovieSource;
  autoPlay?: boolean;
  onTimeUpdate?: (currentTime: number) => void;
  onEnded?: () => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  source,
  autoPlay = false,
  onTimeUpdate,
  onEnded,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playbackTech, setPlaybackTech] = useState<string>('Native HTTP Range');
  const dashAdapterRef = useRef<DashPlaybackAdapter | null>(null);
  const localMsePlayerRef = useRef<LocalMsePlayer | null>(null);
  const abrControllerRef = useRef<AbrController>(new AbrController());

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;

    // Clean up previous playback adapters
    if (dashAdapterRef.current) {
      dashAdapterRef.current.cleanup();
      dashAdapterRef.current = null;
    }

    const sourceType = source.getSourceType();

    if (sourceType === 'upload') {
      const uploadSource = source as UploadedMovieSource;
      if (uploadSource.isAdaptiveReady()) {
        const adapter = new DashPlaybackAdapter(abrControllerRef.current);
        const success = adapter.initialize(uploadSource, video);
        if (success) {
          dashAdapterRef.current = adapter;
          setPlaybackTech('MPEG-DASH + MediaSource (MSE)');
        } else {
          // Fallback to original MP4 HTTP Range
          video.src = uploadSource.getInitialPlayableUrl();
          setPlaybackTech('Native HTTP Range (Original Fallback)');
        }
      } else {
        video.src = uploadSource.getInitialPlayableUrl();
        setPlaybackTech('Native HTTP Range (Original Only)');
      }
    } else if (sourceType === 'local') {
      const localSource = source as LocalFileSource;
      const player = new LocalMsePlayer();
      const initialRendition = localSource.getRepresentations()[0] || {
        resolution: 'original',
        bitrate: 5000000,
        url: localSource.getInitialPlayableUrl(),
      };
      player.initialize(initialRendition, video);
      localMsePlayerRef.current = player;
      setPlaybackTech('Progressive Local Quality Switching');
    } else {
      video.src = source.getInitialPlayableUrl();
      setPlaybackTech('Direct Video Stream');
    }

    if (autoPlay) {
      video.play().catch(() => {});
    }

    return () => {
      if (dashAdapterRef.current) {
        dashAdapterRef.current.cleanup();
        dashAdapterRef.current = null;
      }
    };
  }, [source, autoPlay]);

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    const currentTime = videoRef.current.currentTime;
    if (onTimeUpdate) {
      onTimeUpdate(currentTime);
    }

    // Periodic KrewPlay AbrController check for DASH streams
    if (dashAdapterRef.current && videoRef.current.buffered.length > 0) {
      const bufferedEnd = videoRef.current.buffered.end(videoRef.current.buffered.length - 1);
      const bufferDuration = Math.max(0, bufferedEnd - currentTime);
      dashAdapterRef.current.updateQualityFromKrewPlayAbr(bufferDuration);
    }
  };

  return (
    <div className="relative w-full aspect-video bg-black rounded-3xl overflow-hidden group shadow-2xl">
      <video
        ref={videoRef}
        className="w-full h-full object-contain"
        onTimeUpdate={handleTimeUpdate}
        onEnded={onEnded}
        controls
        playsInline
      />
      {/* Streaming Technology Badge */}
      <div className="absolute top-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-xl border border-white/10 text-[10px] font-bold text-slate-300 pointer-events-none">
        Engine: <span className="text-indigo-400">{playbackTech}</span>
      </div>
    </div>
  );
};
