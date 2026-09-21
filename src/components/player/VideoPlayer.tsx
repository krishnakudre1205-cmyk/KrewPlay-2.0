import React, { useEffect, useRef, useState } from 'react';
import { IMovieSource } from '../../streaming/sources/MovieSource';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';
import { LocalFileSource } from '../../streaming/sources/LocalFileSource';
import { YouTubeSource } from '../../streaming/sources/YouTubeSource';
import { DashPlaybackAdapter } from '../../streaming/dash/DashPlaybackAdapter';
import { LocalMsePlayer } from '../../streaming/local/LocalMsePlayer';
import { AbrController } from '../../streaming/AbrController';
import { SubtitleTrack, AudioTrack } from '../../types';
import { SyncPlaybackTarget, HtmlVideoPlaybackTarget } from '../../sync/SyncPlaybackTarget';
import { YouTubePlayer } from './YouTubePlayer';

export interface VideoPlayerProps {
  source: IMovieSource;
  selectedSubtitleId?: string | null;
  selectedAudioTrackId?: string | null;
  autoPlay?: boolean;
  onTimeUpdate?: (currentTime: number) => void;
  onDurationChange?: (duration: number) => void;
  onEnded?: () => void;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (currentTime: number) => void;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
  onPlaybackTarget?: (target: SyncPlaybackTarget | null) => void;
  selectedQuality?: string;
  onSubtitlesLoaded?: (tracks: SubtitleTrack[]) => void;
  onAudioTracksLoaded?: (tracks: AudioTrack[]) => void;
  onAudioTrackChange?: (track: AudioTrack) => void;
  onAvailableQualitiesLoaded?: (qualities: { resolution: string; bitrate: number; height: number }[]) => void;
  onAbrResolutionChange?: (res: string) => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  source,
  selectedSubtitleId = 'off',
  selectedAudioTrackId,
  selectedQuality,
  autoPlay = false,
  onTimeUpdate,
  onDurationChange,
  onEnded,
  onPlay,
  onPause,
  onSeek,
  onVideoRef,
  onPlaybackTarget,
  onSubtitlesLoaded,
  onAudioTracksLoaded,
  onAudioTrackChange,
  onAvailableQualitiesLoaded,
  onAbrResolutionChange,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playbackTech, setPlaybackTech] = useState<string>('Native HTTP Range');
  const dashAdapterRef = useRef<DashPlaybackAdapter | null>(null);
  const localMsePlayerRef = useRef<LocalMsePlayer | null>(null);
  const abrControllerRef = useRef<AbrController>(new AbrController());

  const subtitleTracks = source ? source.getSubtitles() : [];
  const sourceAudioTracks = source ? source.getAudioTracks() : [];

  useEffect(() => {
    if (onSubtitlesLoaded) {
      onSubtitlesLoaded(subtitleTracks);
    }
  }, [source, onSubtitlesLoaded]);

  useEffect(() => {
    if (onAudioTracksLoaded && sourceAudioTracks.length > 0) {
      onAudioTracksLoaded(sourceAudioTracks);
    }
  }, [source, onAudioTracksLoaded]);

  // Synchronize manual quality selection with DASH adapter
  useEffect(() => {
    if (dashAdapterRef.current && selectedQuality !== undefined && selectedQuality !== 'original') {
      dashAdapterRef.current.setManualQuality(selectedQuality);
    }
  }, [selectedQuality]);

  const sourceId = source?.getId();
  const sourceType = source?.getSourceType();
  const manifestUrl = (source as any)?.getManifestUrl?.() || null;
  const isAdaptiveReady = (source as any)?.isAdaptiveReady?.() || false;
  const isOriginalSelection = selectedQuality === 'original';

  // Notify parent of video element or playback target reference
  useEffect(() => {
    if (sourceType === 'youtube') {
      if (onVideoRef) onVideoRef(null);
      setPlaybackTech('YouTube');
      return;
    }
    if (onVideoRef && videoRef.current) {
      onVideoRef(videoRef.current);
    }
    if (onPlaybackTarget && videoRef.current) {
      onPlaybackTarget(new HtmlVideoPlaybackTarget(videoRef.current));
    }
  }, [onVideoRef, onPlaybackTarget, sourceType]);

  useEffect(() => {
    if (sourceType === 'youtube') {
      setPlaybackTech('YouTube');
      return;
    }

    const video = videoRef.current;
    if (!video || !source) return;

    // Preserve active playback metrics across transitions
    const prevTime = video.currentTime > 0 ? video.currentTime : 0;
    const wasPlaying = !video.paused && !video.ended;
    const prevRate = video.playbackRate || 1.0;

    // Clean up previous playback adapters
    if (dashAdapterRef.current) {
      dashAdapterRef.current.cleanup();
      dashAdapterRef.current = null;
    }

    if (sourceType === 'upload') {
      const uploadSource = source as UploadedMovieSource;
      const shouldUseOriginalDirect = isOriginalSelection && uploadSource.isPlayableOriginal();

      if (!shouldUseOriginalDirect && uploadSource.isAdaptiveReady()) {
        const adapter = new DashPlaybackAdapter(abrControllerRef.current);
        if (selectedQuality && selectedQuality !== 'original') {
          adapter.setManualQuality(selectedQuality);
        }
        const success = adapter.initialize(
          uploadSource,
          video,
          (state) => {
            if (state.availableQualities && state.availableQualities.length > 0 && onAvailableQualitiesLoaded) {
              onAvailableQualitiesLoaded(state.availableQualities);
            }
            if (state.audioTracks && state.audioTracks.length > 0 && onAudioTracksLoaded) {
              onAudioTracksLoaded(state.audioTracks);
            }
            if (state.currentAudioTrackId && onAudioTrackChange) {
              const current = state.audioTracks?.find((t) => t.id === state.currentAudioTrackId);
              if (current) onAudioTrackChange(current);
            }
          },
          autoPlay
        );

        if (success) {
          dashAdapterRef.current = adapter;
          (window as any).__dashAdapter = adapter;
          setPlaybackTech('MPEG-DASH + MediaSource (MSE)');

          // Restore state across handover
          if (prevTime > 0) {
            video.currentTime = prevTime;
            const applyHandoverTime = () => {
              if (Math.abs(video.currentTime - prevTime) > 0.5) {
                video.currentTime = prevTime;
              }
            };
            video.addEventListener('loadedmetadata', applyHandoverTime, { once: true });
            video.addEventListener('canplay', applyHandoverTime, { once: true });
          }
          if (prevRate !== 1.0) {
            video.playbackRate = prevRate;
          }
          if (wasPlaying) {
            video.play().catch(() => {});
          }

          // Check immediately for audio and available video representations
          const tracks = adapter.getAudioTracks();
          if (tracks.length > 0 && onAudioTracksLoaded) {
            onAudioTracksLoaded(tracks);
          }
          const availableQualities = adapter.getAvailableQualities();
          if (availableQualities.length > 0 && onAvailableQualitiesLoaded) {
            onAvailableQualitiesLoaded(availableQualities);
          }
        } else {
          // Fallback to original MP4 HTTP Range
          video.src = uploadSource.getInitialPlayableUrl();
          if (prevTime > 0) video.currentTime = prevTime;
          if (prevRate !== 1.0) video.playbackRate = prevRate;
          if (wasPlaying) video.play().catch(() => {});
          setPlaybackTech('Native HTTP Range (Original Fallback)');
        }
      } else {
        const targetUrl = shouldUseOriginalDirect ? uploadSource.getVideoUrl() : uploadSource.getInitialPlayableUrl();
        if (video.src !== targetUrl) {
          video.src = targetUrl;
          if (prevTime > 0) video.currentTime = prevTime;
          if (prevRate !== 1.0) video.playbackRate = prevRate;
          if (wasPlaying) video.play().catch(() => {});
        }
        const status = uploadSource.getProcessingStatus();
        const isDirectStream = status === 'playable' || uploadSource.getPlayableUrl()?.includes('direct-play.mp4');
        const isProcessing = status === 'processing' || status === 'uploaded';
        setPlaybackTech(
          shouldUseOriginalDirect
            ? 'Native HTTP Range (Original Quality)'
            : isDirectStream
            ? 'Native HTTP Range (First Playable • Fast 720p)'
            : isProcessing
            ? 'Native HTTP Range (Instant Play)'
            : 'Native HTTP Range (Original Only)'
        );
      }
    } else if (sourceType === 'local') {
      const localSource = source as LocalFileSource;
      const initialUrl = localSource.getInitialPlayableUrl();
      if (!initialUrl) {
        setPlaybackTech('Local Media (Host Only)');
        return;
      }
      const player = new LocalMsePlayer();
      const initialRendition = localSource.getRepresentations()[0] || {
        resolution: 'original',
        bitrate: 5000000,
        url: initialUrl,
      };
      player.initialize(initialRendition, video);
      localMsePlayerRef.current = player;
      setPlaybackTech('Progressive Local Quality Switching');
    } else {
      video.src = source.getInitialPlayableUrl();
      setPlaybackTech('Direct Video Stream');
    }

    // Inspect native HTML5 audio tracks if present
    const handleLoadedMetadata = () => {
      if (video && (video as any).audioTracks && (video as any).audioTracks.length > 0) {
        const nativeTracks: AudioTrack[] = [];
        for (let i = 0; i < (video as any).audioTracks.length; i++) {
          const nat = (video as any).audioTracks[i];
          nativeTracks.push({
            id: nat.id || String(i),
            label: nat.label || (nat.language ? nat.language.toUpperCase() : `Track ${i + 1}`),
            language: nat.language || 'und',
            default: nat.enabled,
          });
        }
        if (onAudioTracksLoaded) {
          onAudioTracksLoaded(nativeTracks);
        }
      }
      if (dashAdapterRef.current && onAvailableQualitiesLoaded) {
        const quals = dashAdapterRef.current.getAvailableQualities();
        if (quals.length > 0) onAvailableQualitiesLoaded(quals);
      }
    };
    video.addEventListener('loadedmetadata', handleLoadedMetadata);

    // Global debug handle for automated tests and inspection
    (window as any).__videoPlayer = {
      getDashAdapter: () => dashAdapterRef.current,
      getAudioTracks: () => (dashAdapterRef.current ? dashAdapterRef.current.getAudioTracks() : sourceAudioTracks),
      getCurrentAudioTrack: () => (dashAdapterRef.current ? dashAdapterRef.current.getCurrentAudioTrack() : null),
      selectAudioTrack: (id: string) => {
        if (dashAdapterRef.current) return dashAdapterRef.current.selectAudioTrack(id);
        return false;
      },
      getAvailableQualities: () => (dashAdapterRef.current ? dashAdapterRef.current.getAvailableQualities() : []),
      getAbrController: () => abrControllerRef.current,
    };

    if (autoPlay && video.paused) {
      video.play().catch(() => {});
    }

    return () => {
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {}

      if (dashAdapterRef.current) {
        dashAdapterRef.current.cleanup();
        dashAdapterRef.current = null;
      }
      if (localMsePlayerRef.current) {
        localMsePlayerRef.current.cleanup();
        localMsePlayerRef.current = null;
      }
      try {
        abrControllerRef.current.reset();
      } catch {}

      delete (window as any).__dashAdapter;
      delete (window as any).__videoPlayer;
    };
  }, [sourceId, sourceType, autoPlay, manifestUrl, isAdaptiveReady, isOriginalSelection]);

  // Comprehensive component unmount teardown
  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {}
      }
      if (dashAdapterRef.current) {
        dashAdapterRef.current.cleanup();
        dashAdapterRef.current = null;
      }
      if (localMsePlayerRef.current) {
        localMsePlayerRef.current.cleanup();
        localMsePlayerRef.current = null;
      }
      try {
        abrControllerRef.current.reset();
      } catch {}
      delete (window as any).__dashAdapter;
      delete (window as any).__videoPlayer;
    };
  }, []);

  // Synchronize audio track selection with selectedAudioTrackId prop
  useEffect(() => {
    if (!selectedAudioTrackId) return;

    if (dashAdapterRef.current) {
      dashAdapterRef.current.selectAudioTrack(selectedAudioTrackId);
    } else if (videoRef.current && (videoRef.current as any).audioTracks) {
      const tracks = (videoRef.current as any).audioTracks;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].enabled = tracks[i].id === selectedAudioTrackId || tracks[i].language === selectedAudioTrackId;
      }
    }
  }, [selectedAudioTrackId]);

  const [activeCueText, setActiveCueText] = useState<string | null>(null);

  // Synchronize active TextTrack mode with selectedSubtitleId
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const updateActiveCue = () => {
      if (!selectedSubtitleId || selectedSubtitleId === 'off') {
        setActiveCueText(null);
        return;
      }
      const textTracks = video.textTracks;
      if (!textTracks) {
        setActiveCueText(null);
        return;
      }
      for (let i = 0; i < textTracks.length; i++) {
        const track = textTracks[i];
        if (track.mode === 'showing') {
          // Check cues against current playback timestamp first for immediate responsiveness
          if (track.cues && track.cues.length > 0) {
            const curTime = video.currentTime;
            for (let j = 0; j < track.cues.length; j++) {
              const cue = track.cues[j];
              if (curTime >= cue.startTime && curTime <= cue.endTime) {
                setActiveCueText((cue as any).text || null);
                return;
              }
            }
          }
          const active = track.activeCues;
          if (active && active.length > 0) {
            setActiveCueText((active[0] as any).text || null);
            return;
          }
        }
      }
      setActiveCueText(null);
    };

    const applySubtitleMode = () => {
      const textTracks = video.textTracks;
      if (!textTracks || textTracks.length === 0) return;

      for (let i = 0; i < textTracks.length; i++) {
        const track = textTracks[i];
        const matchingSub =
          subtitleTracks.find(
            (s) =>
              s.id === (track as any).id ||
              s.language === track.language ||
              s.label === track.label
          ) || subtitleTracks[i];

        const isMatch =
          Boolean(selectedSubtitleId) &&
          selectedSubtitleId !== 'off' &&
          ((matchingSub && matchingSub.id === selectedSubtitleId) ||
            track.language === selectedSubtitleId ||
            track.label === selectedSubtitleId ||
            (track as any).id === selectedSubtitleId);

        if (isMatch) {
          track.mode = 'showing';
        } else {
          track.mode = 'disabled';
        }
      }
      updateActiveCue();
    };

    applySubtitleMode();

    const handleCueChange = () => updateActiveCue();
    const handleTimeChange = () => updateActiveCue();

    video.addEventListener('timeupdate', handleTimeChange);
    video.addEventListener('seeked', handleTimeChange);
    video.addEventListener('loadedmetadata', applySubtitleMode);

    if (video.textTracks) {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].addEventListener('cuechange', handleCueChange);
      }
    }

    return () => {
      video.removeEventListener('timeupdate', handleTimeChange);
      video.removeEventListener('seeked', handleTimeChange);
      video.removeEventListener('loadedmetadata', applySubtitleMode);
      if (video.textTracks) {
        for (let i = 0; i < video.textTracks.length; i++) {
          video.textTracks[i].removeEventListener('cuechange', handleCueChange);
        }
      }
    };
  }, [selectedSubtitleId, subtitleTracks]);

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
      dashAdapterRef.current.updateQualityFromKrewPlayAbr(bufferDuration, videoRef.current.playbackRate);
      if (onAbrResolutionChange) {
        const abr = abrControllerRef.current;
        const currentIdx = abr.getCurrentQualityIndex();
        const quals = abr.getQualities();
        if (quals[currentIdx]) {
          onAbrResolutionChange(quals[currentIdx].resolution);
        }
      }
      if (onAvailableQualitiesLoaded) {
        const quals = dashAdapterRef.current.getAvailableQualities();
        if (quals.length > 0) {
          onAvailableQualitiesLoaded(quals);
        }
      }
    }
  };

  const handleSeeked = () => {
    if (videoRef.current && onSeek) {
      onSeek(videoRef.current.currentTime);
    }
  };

  return (
    <div className="relative w-full h-full bg-black overflow-hidden group shadow-2xl flex items-center justify-center">
      {sourceType === 'youtube' ? (
        <YouTubePlayer
          videoId={(source as YouTubeSource).getVideoId()}
          autoPlay={autoPlay}
          onPlaybackTarget={onPlaybackTarget}
          onTimeUpdate={onTimeUpdate}
          onDurationChange={onDurationChange}
          onPlay={onPlay}
          onPause={onPause}
          onEnded={onEnded}
          onSeek={onSeek}
        />
      ) : (
        <>
          <video
            ref={videoRef}
            className="w-full h-full object-contain"
            onTimeUpdate={handleTimeUpdate}
            onEnded={onEnded}
            onPlay={onPlay}
            onPause={onPause}
            onSeeked={handleSeeked}
            playsInline
            crossOrigin="anonymous"
          >
            {subtitleTracks.map((sub) => (
              <track
                key={sub.id}
                id={sub.id}
                kind={sub.kind || 'subtitles'}
                src={sub.src}
                srcLang={sub.language}
                label={sub.label}
                default={sub.default}
              />
            ))}
          </video>

          {/* Active WebVTT Subtitle Render Overlay */}
          {activeCueText && (
            <div
              id="active-subtitle-cue"
              className="absolute bottom-16 left-1/2 -translate-x-1/2 px-5 py-2 rounded-2xl bg-burgundy-950/90 border border-maroon-700/60 text-lavender-50 font-semibold text-sm md:text-base text-center max-w-[85%] shadow-2xl backdrop-blur-md pointer-events-none z-20 transition-all"
            >
              {activeCueText}
            </div>
          )}
        </>
      )}

      {/* Streaming Technology Badge */}
      <div className="absolute top-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-xl border border-white/10 text-[10px] font-bold text-slate-300 pointer-events-none z-10">
        Engine: <span data-testid="playback-tech" className="text-indigo-400">{playbackTech}</span>
      </div>
    </div>
  );
};
