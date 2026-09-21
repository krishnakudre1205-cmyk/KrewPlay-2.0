import React from 'react';
import { ProcessingStatus, ProcessingStage, MovieRendition } from '../../types';
import { Zap, Film, Loader2, AlertTriangle, Play } from 'lucide-react';

interface ProcessingStatusBadgeProps {
  status?: ProcessingStatus;
  progress?: number;
  stage?: ProcessingStage;
  firstPlayableEta?: string;
  fullDashEta?: string;
  encodingSpeed?: string;
  isOriginalPlayable?: boolean;
  isInstantPlayReady?: boolean;
  renditions?: (MovieRendition | string)[];
  className?: string;
  onRetry?: () => void;
}

export const ProcessingStatusBadge: React.FC<ProcessingStatusBadgeProps> = ({
  status = 'ready_original_only',
  progress = 0,
  stage,
  firstPlayableEta,
  fullDashEta,
  encodingSpeed,
  isOriginalPlayable = false,
  isInstantPlayReady = false,
  renditions = [],
  className = '',
  onRetry,
}) => {
  const canStartWatching = isInstantPlayReady || isOriginalPlayable || status === 'playable';

  // 1. FULL AUTO ABR READY
  if (status === 'ready_adaptive' || stage === 'ready_adaptive') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 shadow-sm ${className}`}
      >
        <Zap className="w-3 h-3 fill-current text-emerald-400" />
        <span>✅ Adaptive Ready</span>
      </span>
    );
  }

  // 2. WATCH-READY NOW (First Playable MP4 is done, background DASH continuing)
  if (status === 'playable' || stage === 'adaptive_processing' || canStartWatching) {
    const readyResolutions = Array.isArray(renditions)
      ? renditions.map((r: any) => (typeof r === 'string' ? r : r.resolution)).filter((r: string) => r && r !== 'original')
      : [];
    const allLadder = ['1080p', '720p', '480p', '360p'];
    const preparingResolutions = allLadder.filter((r) => !readyResolutions.includes(r as any));

    return (
      <div className={`inline-flex flex-col gap-1 ${className}`}>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 shadow-sm">
          <Play className="w-3 h-3 fill-current" />
          <span>▶ START WATCHING</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[9px] font-medium text-emerald-400 pl-0.5">
          <span>🟢 Watch-ready now</span>
        </span>
        <span className="inline-flex items-center gap-1 text-[8.5px] text-lavender-300/80 pl-0.5">
          <Loader2 className="w-2.5 h-2.5 animate-spin text-maroon-400 shrink-0" />
          <span>
            {fullDashEta && fullDashEta !== 'Calculating estimate...'
              ? `Auto Quality: Preparing in background (~${fullDashEta})`
              : 'Auto Quality: Preparing in background'}
          </span>
        </span>
        {readyResolutions.length > 0 && (
          <span className="text-[8px] text-lavender-300/90 pl-0.5">
            Available: <span className="text-emerald-400 font-semibold">{readyResolutions.join(' • ')}</span>
          </span>
        )}
        {preparingResolutions.length > 0 && (
          <span className="text-[8px] text-lavender-400/60 pl-0.5">
            Preparing: {preparingResolutions.join(' • ')}
          </span>
        )}
      </div>
    );
  }

  // 3. ANALYZING
  if (stage === 'analyzing') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-indigo-500/15 border border-indigo-500/35 text-indigo-300 ${className}`}
      >
        <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
        <span>Analyzing movie...</span>
      </span>
    );
  }

  // 4. PREPARING FIRST PLAYABLE (With honest ETA)
  if (status === 'processing' || status === 'uploaded' || stage === 'preparing_first_playable') {
    return (
      <div className={`inline-flex flex-col gap-1.5 ${className}`}>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-indigo-500/15 border border-indigo-500/35 text-indigo-300">
          <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
          <span>Preparing first playable version... ({progress}%)</span>
        </span>
        <div className="pl-0.5 flex flex-col gap-0.5 text-[9px]">
          <div className="text-cyan-300/90 font-medium">
            First watchable: <span className="text-white font-semibold">{firstPlayableEta || 'Calculating estimate...'}</span>
          </div>
          <div className="text-lavender-400/80">
            Full Auto ABR: <span className="text-lavender-300">{fullDashEta || 'Calculating estimate...'}</span>
          </div>
          {encodingSpeed && (
            <div className="text-lavender-400/60 text-[8px]">
              Encoding Speed: {encodingSpeed}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. READY ORIGINAL ONLY
  if (status === 'ready_original_only') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 ${className}`}
      >
        <Film className="w-3 h-3" />
        <span>Original Playback Ready</span>
      </span>
    );
  }

  // 6. PROCESSING FAILED
  if (status === 'processing_failed') {
    return (
      <div className={`inline-flex flex-col gap-1 ${className}`}>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-500/15 border border-rose-500/35 text-rose-400">
          <AlertTriangle className="w-3 h-3 text-rose-400" />
          <span>Unable to prepare this video</span>
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRetry();
            }}
            className="self-start text-[9px] text-maroon-300 hover:text-white underline pl-0.5 cursor-pointer"
          >
            Retry processing
          </button>
        )}
      </div>
    );
  }

  return null;
};
