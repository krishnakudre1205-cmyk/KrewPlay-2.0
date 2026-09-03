import React from 'react';
import { ProcessingStatus } from '../../types';
import { Zap, Film, Loader2, AlertTriangle, Clock } from 'lucide-react';

interface ProcessingStatusBadgeProps {
  status?: ProcessingStatus;
  progress?: number;
  className?: string;
}

export const ProcessingStatusBadge: React.FC<ProcessingStatusBadgeProps> = ({
  status = 'ready_original_only',
  progress = 0,
  className = '',
}) => {
  switch (status) {
    case 'ready_adaptive':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 ${className}`}
        >
          <Zap className="w-3 h-3 fill-current" />
          <span>Adaptive Ready (DASH)</span>
        </span>
      );

    case 'ready_original_only':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 ${className}`}
        >
          <Film className="w-3 h-3" />
          <span>Original Playback Ready</span>
        </span>
      );

    case 'processing':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 ${className}`}
        >
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Processing ({progress}%)</span>
        </span>
      );

    case 'uploaded':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-500/10 border border-amber-500/30 text-amber-400 ${className}`}
        >
          <Clock className="w-3 h-3" />
          <span>Transcode Queued</span>
        </span>
      );

    case 'processing_failed':
      return (
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-500/10 border border-rose-500/30 text-rose-400 ${className}`}
        >
          <AlertTriangle className="w-3 h-3" />
          <span>Processing Failed</span>
        </span>
      );

    default:
      return null;
  }
};
