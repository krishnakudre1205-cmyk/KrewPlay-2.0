import React, { useEffect, useRef, useState } from 'react';
import { IMovieSource } from '../../streaming/sources/MovieSource';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';
import { LocalFileSource } from '../../streaming/sources/LocalFileSource';
import { DashPlaybackAdapter } from '../../streaming/dash/DashPlaybackAdapter';
import { LocalMsePlayer } from '../../streaming/local/LocalMsePlayer';
import { AbrController } from '../../streaming/AbrController';
import { SubtitleTrack, AudioTrack } from '../../types';

export interface VideoPlayerProps {
  source: IMovieSource;
  selectedSubtitleId?: string | null;
  selectedAudioTrackId?: string | null;
  autoPlay?: boolean;
  onTimeUpdate?: (currentTime: number) => void;
  onEnded?: () => void;
  onPlay?: () => void;
  onPause?: () => void;
  onSeek?: (currentTime: number) => void;
  onVideoRef?: (el: HTMLVideoElement | null) => void;
  onSubtitlesLoaded?: (tracks: SubtitleTrack[]) => void;
  onAudioTracksLoaded?: (tracks: AudioTrack[]) => void;
  onAudioTrackChange?: (track: AudioTrack) => void;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  source,
  selectedSubtitleId = 'off',
  selectedAudioTrackId,
  autoPlay = false,
  onTimeUpdate,
  onEnded,
  onPlay,
  onPause,
  onSeek,
  onVideoRef,
  onSubtitlesLoaded,
  onAudioTracksLoaded,
  onAudioTrackChange,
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

  // Notify parent of video element reference
  useEffect(() => {
    if (onVideoRef && videoRef.current) {
      onVideoRef(videoRef.current);
    }
  }, [onVideoRef]);

  const sourceId = source?.getId();
  const sourceType = source?.getSourceType();

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !source) return;

    // Clean up previous playback adapters
    if (dashAdapterRef.current) {
      dashAdapterRef.current.cleanup();
      dashAdapterRef.current = null;
    }

    if (sourceType === 'upload') {
      const uploadSource = source as UploadedMovieSource;
      if (uploadSource.isAdaptiveReady()) {
        const adapter = new DashPlaybackAdapter(abrControllerRef.current);
        const success = adapter.initialize(uploadSource, video, (state) => {
          if (state.audioTracks && state.audioTracks.length > 0 && onAudioTracksLoaded) {
            onAudioTracksLoaded(state.audioTracks);
          }
          if (state.currentAudioTrackId && onAudioTrackChange) {
            const current = state.audioTracks?.find((t) => t.id === state.currentAudioTrackId);
            if (current) onAudioTrackChange(current);
          }
        });

        if (success) {
          dashAdapterRef.current = adapter;
          (window as any).__dashAdapter = adapter;
          setPlaybackTech('MPEG-DASH + MediaSource (MSE)');

          // Check immediately for any audio tracks
          const tracks = adapter.getAudioTracks();
          if (tracks.length > 0 && onAudioTracksLoaded) {
            onAudioTracksLoaded(tracks);
          }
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
    };
    video.addEventListener('loadedmetadata', handleLoadedMetadata);

    // Global debug handle for automated tests
    (window as any).__videoPlayer = {
      getDashAdapter: () => dashAdapterRef.current,
      getAudioTracks: () => (dashAdapterRef.current ? dashAdapterRef.current.getAudioTracks() : sourceAudioTracks),
      getCurrentAudioTrack: () => (dashAdapterRef.current ? dashAdapterRef.current.getCurrentAudioTrack() : null),
      selectAudioTrack: (id: string) => {
        if (dashAdapterRef.current) return dashAdapterRef.current.selectAudioTrack(id);
        return false;
      },
    };

    if (autoPlay) {
      video.play().catch(() => {});
    }

    return () => {
      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      if (dashAdapterRef.current) {
        dashAdapterRef.current.cleanup();
        dashAdapterRef.current = null;
      }
      delete (window as any).__dashAdapter;
      delete (window as any).__videoPlayer;
    };
  }, [sourceId, sourceType, autoPlay]);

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
      dashAdapterRef.current.updateQualityFromKrewPlayAbr(bufferDuration);
    }
  };

  const handleSeeked = () => {
    if (videoRef.current && onSeek) {
      onSeek(videoRef.current.currentTime);
    }
  };

  return (
    <div className="relative w-full aspect-video bg-black rounded-3xl overflow-hidden group shadow-2xl">
      <video
        ref={videoRef}
        className="w-full h-full object-contain"
        onTimeUpdate={handleTimeUpdate}
        onEnded={onEnded}
        onPlay={onPlay}
        onPause={onPause}
        onSeeked={handleSeeked}
        controls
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

      {/* Streaming Technology Badge */}
      <div className="absolute top-3 left-3 bg-black/60 backdrop-blur-md px-3 py-1 rounded-xl border border-white/10 text-[10px] font-bold text-slate-300 pointer-events-none z-10">
        Engine: <span className="text-indigo-400">{playbackTech}</span>
      </div>
    </div>
  );
};
