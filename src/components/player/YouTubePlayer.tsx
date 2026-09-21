import React, { useEffect, useRef, useState } from 'react';
import { SyncPlaybackTarget, YouTubePlaybackTarget } from '../../sync/SyncPlaybackTarget';
import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';

export interface YouTubePlayerProps {
  videoId: string;
  autoPlay?: boolean;
  onPlaybackTarget?: (target: SyncPlaybackTarget | null) => void;
  onTimeUpdate?: (time: number) => void;
  onDurationChange?: (duration: number) => void;
  onPlay?: () => void;
  onPause?: () => void;
  onEnded?: () => void;
  onSeek?: (time: number) => void;
}

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: (() => void) | undefined;
    __ytApiLoading?: boolean;
    __ytApiReadyCallbacks?: Array<() => void>;
    __youtubeTarget?: YouTubePlaybackTarget;
  }
}

/**
 * Loads the official YouTube IFrame Player API script singleton
 */
function loadYouTubeIframeApi(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') return resolve();

    if (window.YT && window.YT.Player) {
      return resolve();
    }

    if (!window.__ytApiReadyCallbacks) {
      window.__ytApiReadyCallbacks = [];
    }
    window.__ytApiReadyCallbacks.push(resolve);

    if (window.__ytApiLoading) {
      return;
    }

    window.__ytApiLoading = true;

    const existingScript = document.getElementById('youtube-iframe-api');
    if (!existingScript) {
      const script = document.createElement('script');
      script.id = 'youtube-iframe-api';
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === 'function') {
        try {
          prevReady();
        } catch {}
      }
      const callbacks = window.__ytApiReadyCallbacks || [];
      window.__ytApiReadyCallbacks = [];
      callbacks.forEach((cb) => cb());
    };
  });
}

export const YouTubePlayer: React.FC<YouTubePlayerProps> = ({
  videoId,
  autoPlay = false,
  onPlaybackTarget,
  onTimeUpdate,
  onDurationChange,
  onPlay,
  onPause,
  onEnded,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<any>(null);
  const targetRef = useRef<YouTubePlaybackTarget | null>(null);
  const timePollRef = useRef<any>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let isSubscribed = true;
    setIsLoading(true);
    setErrorMessage(null);

    // Initialize target
    const target = new YouTubePlaybackTarget();
    targetRef.current = target;
    window.__youtubeTarget = target;
    if (onPlaybackTarget) {
      onPlaybackTarget(target);
    }
    if (onSeek) {
      target.addEventListener('seeked', (time: number) => onSeek(time));
    }

    loadYouTubeIframeApi().then(() => {
      if (!isSubscribed || !containerRef.current) return;

      // Create internal element for YouTube replacement
      const playerDiv = document.createElement('div');
      playerDiv.id = `yt-embed-${Math.random().toString(36).substring(2, 9)}`;
      containerRef.current.innerHTML = '';
      containerRef.current.appendChild(playerDiv);

      try {
        const player = new window.YT.Player(playerDiv, {
          videoId,
          playerVars: {
            autoplay: autoPlay ? 1 : 0,
            controls: 1, // Retain native accessibility while KrewPlay overlay syncs
            modestbranding: 1,
            rel: 0,
            enablejsapi: 1,
            origin: typeof window !== 'undefined' ? window.location.origin : undefined,
            playsinline: 1,
            fs: 0, // KrewPlay player container handles fullscreen
          },
          events: {
            onReady: (event: any) => {
              if (!isSubscribed) return;
              setIsLoading(false);
              playerRef.current = event.target;
              (window as any).__ytPlayer = event.target;
              (window as any).__ytTarget = target;
              target.setPlayer(event.target);
              target.markReady();

              const dur = event.target.getDuration();
              if (dur && onDurationChange) {
                onDurationChange(dur);
              }

              if (autoPlay) {
                try {
                  event.target.playVideo();
                } catch {}
              }
            },
            onStateChange: (event: any) => {
              if (!isSubscribed) return;
              const state = event.data;
              target.handlePlayerStateChange(state);

              if (state === 1) {
                // PLAYING
                if (onPlay) onPlay();
              } else if (state === 2) {
                // PAUSED
                if (onPause) onPause();
              } else if (state === 0) {
                // ENDED
                if (onEnded) onEnded();
              }

              const dur = event.target?.getDuration?.();
              if (dur && onDurationChange) {
                onDurationChange(dur);
              }
            },
            onError: (event: any) => {
              if (!isSubscribed) return;
              setIsLoading(false);
              const code = event.data;
              let msg = 'An error occurred while loading this YouTube video.';
              if (code === 101 || code === 150) {
                msg = 'This YouTube video cannot be played inside KrewPlay because embedding is unavailable for this video.';
              } else if (code === 100) {
                msg = 'This YouTube video could not be found. It may have been removed or marked private.';
              } else if (code === 2) {
                msg = 'Invalid YouTube video URL or parameters.';
              } else if (code === 5) {
                msg = 'The requested content cannot be played in an embedded HTML5 player.';
              }
              setErrorMessage(msg);
            },
          },
        });

        playerRef.current = player;
      } catch (err: any) {
        console.error('[YouTubePlayer] Error initializing YT.Player:', err);
        if (isSubscribed) {
          setIsLoading(false);
          setErrorMessage('Unable to initialize the YouTube player. Please check your internet connection.');
        }
      }
    });

    // Time update polling
    timePollRef.current = setInterval(() => {
      if (targetRef.current && targetRef.current.isReady()) {
        const cur = targetRef.current.getCurrentTime();
        if (onTimeUpdate) {
          onTimeUpdate(cur);
        }
        const dur = targetRef.current.getDuration();
        if (dur && onDurationChange) {
          onDurationChange(dur);
        }
      }
    }, 250);

    return () => {
      isSubscribed = false;
      if (timePollRef.current) {
        clearInterval(timePollRef.current);
        timePollRef.current = null;
      }
      if (targetRef.current) {
        targetRef.current.cleanup();
        targetRef.current = null;
      }
      if (onPlaybackTarget) {
        onPlaybackTarget(null);
      }
      if (playerRef.current && typeof playerRef.current.destroy === 'function') {
        try {
          playerRef.current.destroy();
        } catch {}
        playerRef.current = null;
      }
      delete (window as any).__youtubeTarget;
      delete (window as any).__ytPlayer;
      delete (window as any).__ytTarget;
    };
  }, [videoId]);

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
      {/* Target DOM Mount Point for YouTube IFrame */}
      <div
        ref={containerRef}
        id="krewplay-youtube-embed-container"
        className="w-full h-full [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0 pointer-events-auto"
      />

      {/* Loading Indicator */}
      {isLoading && !errorMessage && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-burgundy-950/80 backdrop-blur-sm gap-3">
          <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
          <span className="text-xs font-semibold text-lavender-200">Loading YouTube stream...</span>
        </div>
      )}

      {/* Embedded Restriction / Error Card */}
      {errorMessage && (
        <div data-testid="youtube-error-card" className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 bg-burgundy-950/95 backdrop-blur-md text-center">
          <div className="p-4 rounded-3xl bg-burgundy-900/60 border border-burgundy-700/60 max-w-md space-y-4 shadow-2xl">
            <div className="inline-flex p-3 rounded-2xl bg-amber-500/20 text-amber-300 border border-amber-500/30">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h3 className="text-base font-bold text-white tracking-tight">
              Playback Unavailable
            </h3>
            <p className="text-xs text-lavender-300 leading-relaxed">
              {errorMessage}
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              <a
                href={`https://www.youtube.com/watch?v=${videoId}`}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-maroon-700 to-maroon-600 hover:from-maroon-600 hover:to-maroon-500 text-white text-xs font-bold shadow-lg transition-transform hover:scale-105"
              >
                <span>Watch on YouTube</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
