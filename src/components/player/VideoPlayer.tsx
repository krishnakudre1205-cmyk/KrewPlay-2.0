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
  /** Stream from My PC connection mode (only used for sourceType 'lan'). */
  streamMode?: 'local' | 'remote';
  /** Quality label shown in the PC stream stats overlay. */
  streamQualityLabel?: string;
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
  streamMode = 'local',
  streamQualityLabel,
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
  const [lanPlaybackError, setLanPlaybackError] = useState<string | null>(null);
  const [lanStats, setLanStats] = useState<{
    speedMbps: number | null;
    buffering: boolean;
    bufferedAhead: number;
    connection: 'checking' | 'good' | 'fair' | 'poor';
  }>({ speedMbps: null, buffering: false, bufferedAhead: 0, connection: 'checking' });
  const lanRecoveryRef = useRef({ attempts: 0, lastTime: 0 });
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
    setLanPlaybackError(null);

    // Preserve active playback metrics across transitions
    const prevTime = video.currentTime > 0 ? video.currentTime : 0;
    const wasPlaying = !video.paused && !video.ended;
    const prevRate = video.playbackRate || 1.0;
    lanRecoveryRef.current = { attempts: 0, lastTime: prevTime };
    let lanProbeTimer: ReturnType<typeof setInterval> | null = null;
    let lanProbeAbort: AbortController | null = null;
    const lanCleanup: Array<() => void> = [];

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
    } else if (sourceType === 'lan') {
      const streamUrl = source.getInitialPlayableUrl();
      video.src = streamUrl;
      setPlaybackTech(
        streamMode === 'remote'
          ? 'Remote Direct HTTP Range (Tailscale)'
          : 'LAN Direct HTTP Range'
      );
      setLanStats({ speedMbps: null, buffering: false, bufferedAhead: 0, connection: 'checking' });

      const setBuffering = (buffering: boolean) => {
        setLanStats((prev) => ({ ...prev, buffering }));
      };
      const onWaiting = () => setBuffering(true);
      const onStalled = () => setBuffering(true);
      const onPlaying = () => {
        setBuffering(false);
        lanRecoveryRef.current.attempts = 0;
      };
      const onCanPlay = () => setBuffering(false);
      const onProgress = () => {
        try {
          if (video.buffered.length > 0) {
            const ahead = Math.max(0, video.buffered.end(video.buffered.length - 1) - video.currentTime);
            setLanStats((prev) => ({ ...prev, bufferedAhead: ahead }));
          }
        } catch {}
      };
      video.addEventListener('waiting', onWaiting);
      video.addEventListener('stalled', onStalled);
      video.addEventListener('playing', onPlaying);
      video.addEventListener('canplay', onCanPlay);
      video.addEventListener('progress', onProgress);
      lanCleanup.push(() => {
        video.removeEventListener('waiting', onWaiting);
        video.removeEventListener('stalled', onStalled);
        video.removeEventListener('playing', onPlaying);
        video.removeEventListener('canplay', onCanPlay);
        video.removeEventListener('progress', onProgress);
      });

      // Measure the current download speed with a small HTTP Range request.
      // This shows the real speed between this device and the PC server.
      lanProbeAbort = new AbortController();
      const probeSpeed = async () => {
        if (lanProbeAbort?.signal.aborted) return;
        const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
        try {
          const res = await fetch(streamUrl, {
            method: 'GET',
            cache: 'no-store',
            headers: { Range: 'bytes=0-131071' },
            signal: lanProbeAbort?.signal,
          });
          if (!res.ok) return;
          const buf = await res.arrayBuffer();
          const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const seconds = Math.max(0.001, (endedAt - startedAt) / 1000);
          const mbps = (buf.byteLength * 8) / seconds / 1_000_000;
          const connection = mbps >= 4 ? 'good' : mbps >= 1.5 ? 'fair' : 'poor';
          setLanStats((prev) => ({ ...prev, speedMbps: mbps, connection }));
        } catch {
          // A failed probe is not a playback error. Keep the last value.
        }
      };
      probeSpeed();
      lanProbeTimer = setInterval(probeSpeed, 6000);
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
      if (lanProbeTimer) clearInterval(lanProbeTimer);
      lanProbeAbort?.abort();
      lanCleanup.forEach((fn) => fn());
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
  }, [sourceId, sourceType, autoPlay, manifestUrl, isAdaptiveReady, isOriginalSelection, streamMode]);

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
    if (sourceType === 'lan') {
      lanRecoveryRef.current.lastTime = currentTime;
    }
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

  const handleVideoError = () => {
    if (sourceType !== 'lan') return;
    const video = videoRef.current;
    const code = video?.error?.code;
    if (code === 2) {
      // Network interruption: try to reconnect and resume where playback stopped.
      if (video && lanRecoveryRef.current.attempts < 2) {
        lanRecoveryRef.current.attempts += 1;
        const resumeAt = lanRecoveryRef.current.lastTime || video.currentTime || 0;
        setLanStats((prev) => ({ ...prev, buffering: true, connection: 'poor' }));
        window.setTimeout(() => {
          const el = videoRef.current;
          if (!el) return;
          try {
            el.src = source.getInitialPlayableUrl();
            el.load();
            const onMeta = () => {
              try {
                if (resumeAt > 1) el.currentTime = resumeAt;
                el.play().catch(() => {});
              } catch {}
              el.removeEventListener('loadedmetadata', onMeta);
            };
            el.addEventListener('loadedmetadata', onMeta);
          } catch {}
        }, 1200);
        return;
      }
      setLanPlaybackError(
        streamMode === 'remote'
          ? 'The connection to the PC server was lost. Check that the server is still running and Tailscale is connected on both devices, then reconnect.'
          : 'The connection to the PC server was lost. Check that the server is still running and both devices are on the same Wi-Fi, then reconnect.'
      );
    } else if (code === 4 || code === 3) {
      setLanPlaybackError(
        'This browser cannot play this file. The format or codec is not supported. MP4 (H.264/AAC) and WebM (VP8/VP9) work in most browsers. MKV, AVI and some codecs do not. Convert the file or choose another movie.'
      );
    } else {
      setLanPlaybackError('The movie could not be loaded from the PC server. Check the server and press Connect again.');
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
            onError={handleVideoError}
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

          {/* LAN Playback Error Overlay (unsupported codec or connection loss) */}
          {sourceType === 'lan' && lanPlaybackError && (
            <div
              data-testid="lan-playback-error"
              className="absolute inset-0 bg-burgundy-950/95 backdrop-blur-sm z-30 flex flex-col items-center justify-center p-6 text-center"
            >
              <div className="max-w-md space-y-2">
                <h3 className="text-base font-bold text-amber-300">Cannot play this movie from the PC</h3>
                <p className="text-xs text-lavender-200/80 leading-relaxed">{lanPlaybackError}</p>
              </div>
            </div>
          )}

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

      {/* Stream from My PC: live streaming speed, connection quality and buffering */}
      {sourceType === 'lan' && (
        <div
          data-testid="pc-stream-stats"
          className="absolute top-3 right-3 bg-black/60 backdrop-blur-md px-3 py-2 rounded-xl border border-white/10 text-[10px] font-semibold text-slate-300 pointer-events-none z-10 space-y-0.5 text-right"
        >
          <div>
            Speed:{' '}
            <span data-testid="pc-stream-speed" className="text-indigo-400">
              {lanStats.speedMbps === null ? 'Measuring...' : `${lanStats.speedMbps.toFixed(1)} Mbps`}
            </span>
          </div>
          <div>
            Connection:{' '}
            <span
              data-testid="pc-stream-quality"
              className={
                lanStats.connection === 'good'
                  ? 'text-emerald-400'
                  : lanStats.connection === 'fair'
                  ? 'text-amber-300'
                  : lanStats.connection === 'poor'
                  ? 'text-red-400'
                  : 'text-slate-300'
              }
            >
              {lanStats.connection === 'checking'
                ? 'Checking...'
                : lanStats.connection === 'good'
                ? 'Good'
                : lanStats.connection === 'fair'
                ? 'Fair'
                : 'Poor'}
            </span>
          </div>
          <div>
            Buffer:{' '}
            <span
              data-testid="pc-stream-buffering"
              className={lanStats.buffering ? 'text-amber-300' : 'text-emerald-400'}
            >
              {lanStats.buffering
                ? 'Buffering...'
                : `OK${lanStats.bufferedAhead > 0 ? ` • ${lanStats.bufferedAhead.toFixed(1)}s ahead` : ''}`}
            </span>
          </div>
          <div>
            Quality:{' '}
            <span data-testid="pc-stream-quality-label" className="text-indigo-400">
              {streamQualityLabel || 'Original'}
            </span>
          </div>
          {streamMode === 'remote' && (
            <div className="text-[9px] font-medium text-lavender-300/70">
              Remote speed depends on the PC upload speed
            </div>
          )}
        </div>
      )}
    </div>
  );
};
