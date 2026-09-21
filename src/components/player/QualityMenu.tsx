import React, { useState, useRef, useEffect } from 'react';
import { Sliders, Check, Loader2 } from 'lucide-react';

export interface QualityMenuProps {
  selectedQuality: string; // 'auto' | 'original' | '1080p' | '720p' | '480p' | '360p'
  onSelectQuality: (quality: string) => void;
  availableRepresentations?: string[]; // e.g. ['720p', '480p', '360p']
  activeAbrResolution?: string | null; // e.g. '720p' when on auto
  isOriginalAvailable?: boolean;
  isProcessingRenditions?: boolean;
}

export const QualityMenu: React.FC<QualityMenuProps> = ({
  selectedQuality,
  onSelectQuality,
  availableRepresentations,
  activeAbrResolution,
  isOriginalAvailable = false,
  isProcessingRenditions = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const STANDARD_LADDER = [
    { resolution: '1080p', label: '1080p (FHD)', bitrate: '4.5 Mbps' },
    { resolution: '720p', label: '720p (HD)', bitrate: '2.5 Mbps' },
    { resolution: '480p', label: '480p (SD)', bitrate: '1.2 Mbps' },
    { resolution: '360p', label: '360p (LD)', bitrate: '600 kbps' },
  ];

  // Determine button display label
  const getButtonLabel = () => {
    if (selectedQuality === 'auto') {
      return activeAbrResolution ? `Auto (${activeAbrResolution})` : 'Auto';
    }
    if (selectedQuality === 'original') {
      return 'Original';
    }
    return selectedQuality;
  };

  return (
    <div className="relative" ref={menuRef}>
      <button
        id="quality-selector-btn"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Video Quality"
        aria-haspopup="true"
        aria-expanded={isOpen}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
          selectedQuality !== 'auto'
            ? 'bg-maroon-700/70 border-maroon-500/80 text-white shadow-sm shadow-maroon-900/50'
            : 'bg-burgundy-900/60 border-burgundy-800 text-lavender-300 hover:text-white hover:bg-burgundy-800'
        }`}
        title={`Video Quality: ${getButtonLabel()}`}
      >
        <Sliders className="w-3.5 h-3.5" />
        <span id="current-quality-label">{getButtonLabel()}</span>
      </button>

      {isOpen && (
        <div
          id="quality-menu-dropdown"
          className="absolute bottom-full right-0 mb-2 w-64 bg-burgundy-950/95 border border-burgundy-800 rounded-2xl p-2 shadow-2xl backdrop-blur-xl z-40 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="px-3 py-1.5 text-[10px] font-bold text-lavender-400/70 uppercase tracking-wider border-b border-burgundy-900/50 flex items-center justify-between">
            <span>Video Quality (Local)</span>
            <span className="text-[9px] text-emerald-400 font-medium">Your device only</span>
          </div>

          {/* 1. AUTO (ABR Controlled) */}
          <button
            id="quality-opt-auto"
            data-quality="auto"
            onClick={() => {
              onSelectQuality('auto');
              setIsOpen(false);
            }}
            className={`flex items-start justify-between px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
              selectedQuality === 'auto'
                ? 'bg-maroon-700/50 text-white font-bold'
                : 'text-lavender-200 hover:bg-burgundy-900/60 hover:text-white'
            }`}
          >
            <div className="flex flex-col">
              <div className="flex items-center gap-1.5 text-xs">
                <span>Auto</span>
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Recommended
                </span>
              </div>
              <span className="text-[10px] text-lavender-400/80 font-normal">
                {activeAbrResolution ? `Currently streaming ${activeAbrResolution}` : 'Automatically adjusts to connection'}
              </span>
            </div>
            {selectedQuality === 'auto' && <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />}
          </button>

          {/* 2. ORIGINAL (Direct HTTP Range, Browser-Compatible Only) */}
          {isOriginalAvailable && (
            <button
              id="quality-opt-original"
              data-quality="original"
              onClick={() => {
                onSelectQuality('original');
                setIsOpen(false);
              }}
              className={`flex items-start justify-between px-3 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                selectedQuality === 'original'
                  ? 'bg-maroon-700/50 text-white font-bold'
                  : 'text-lavender-200 hover:bg-burgundy-900/60 hover:text-white'
              }`}
            >
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5 text-xs">
                  <span>Original Source</span>
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    Native
                  </span>
                </div>
                <span className="text-[10px] text-lavender-400/80 font-normal">
                  Direct HTTP stream • Non-adaptive
                </span>
              </div>
              {selectedQuality === 'original' && <Check className="w-4 h-4 text-purple-400 shrink-0 mt-0.5" />}
            </button>
          )}

          <div className="my-1 border-t border-burgundy-900/40" />

          {/* 3. MANUAL RESOLUTION LADDER */}
          <div className="px-3 py-1 text-[9px] font-bold text-lavender-400/50 uppercase tracking-wider">
            Lock Quality
          </div>

          {STANDARD_LADDER.map((item) => {
            const isSelected = selectedQuality === item.resolution;
            const isReady = availableRepresentations && availableRepresentations.length > 0
              ? availableRepresentations.includes(item.resolution)
              : false;

            return (
              <button
                key={item.resolution}
                id={`quality-opt-${item.resolution}`}
                data-quality={item.resolution}
                disabled={!isReady}
                onClick={() => {
                  if (isReady) {
                    onSelectQuality(item.resolution);
                    setIsOpen(false);
                  }
                }}
                className={`flex items-center justify-between px-3 py-1.5 rounded-xl text-xs transition-colors ${
                  !isReady
                    ? 'text-lavender-400/40 cursor-not-allowed'
                    : isSelected
                    ? 'bg-maroon-700/50 text-white font-bold cursor-pointer'
                    : 'text-lavender-300 hover:bg-burgundy-900/60 hover:text-white cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span>{item.label}</span>
                  {!isReady && (
                    <span className="flex items-center gap-1 text-[9px] text-amber-400/80 bg-amber-400/10 px-1.5 py-0.5 rounded">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      Preparing
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-lavender-400/60 font-normal">{item.bitrate}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-lavender-200" />}
                </div>
              </button>
            );
          })}

          {isProcessingRenditions && (
            <div className="mt-1 px-3 py-1.5 bg-burgundy-900/40 rounded-xl border border-burgundy-800/40 text-[10px] text-lavender-400 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 text-pink-400 animate-spin shrink-0" />
              <span>Higher resolutions are processing in background</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
