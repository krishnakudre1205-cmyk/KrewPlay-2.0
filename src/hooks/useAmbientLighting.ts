import { useEffect, useRef, useState } from 'react';

export interface AmbientColors {
  primary: string;
  secondary: string;
  accent: string;
  isDynamic: boolean;
}

// KrewPlay signature velvet maroon & purple cinematic fallback palette
export const SIGNATURE_CINEMA_COLORS: AmbientColors = {
  primary: 'rgba(168, 85, 247, 0.28)', // Luminous purple
  secondary: 'rgba(136, 19, 55, 0.38)', // Deep velvet maroon
  accent: 'rgba(236, 72, 153, 0.22)', // Subtle pink accent
  isDynamic: false,
};

export interface UseAmbientLightingOptions {
  isEnabled: boolean;
  sampleIntervalMs?: number;
}

/**
 * Calculates a slightly saturated, clamped rgba color for cinematic ambient lighting.
 * Clamps brightness so background never washes out video or controls.
 */
export function toClampedRgba(r: number, g: number, b: number, alpha: number): string {
  // If scene is near black, softly blend in signature maroon/purple tint
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luminance < 15) {
    return `rgba(136, 19, 55, ${alpha})`;
  }

  // Slight saturation enhancement for cinematic vibrance
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let satR = r;
  let satG = g;
  let satB = b;

  if (delta > 10) {
    satR = Math.min(255, Math.round(r + (r - luminance) * 0.25));
    satG = Math.min(255, Math.round(g + (g - luminance) * 0.25));
    satB = Math.min(255, Math.round(b + (b - luminance) * 0.25));
  }

  return `rgba(${satR}, ${satG}, ${satB}, ${alpha})`;
}

/**
 * Extracts ambient colors from canvas image data (Left, Right, Center)
 * Returns AmbientColors or null if tainted/error.
 */
export function extractFrameColors(
  ctx: CanvasRenderingContext2D,
  width = 16,
  height = 9
): AmbientColors | null {
  try {
    const imgData = ctx.getImageData(0, 0, width, height).data;

    // Sample Left Half (columns 0..7) vs Right Half (columns 8..15)
    let leftR = 0, leftG = 0, leftB = 0, leftCount = 0;
    let rightR = 0, rightG = 0, rightB = 0, rightCount = 0;
    let centerR = 0, centerG = 0, centerB = 0, centerCount = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];

        if (x < Math.floor(width / 2)) {
          leftR += r;
          leftG += g;
          leftB += b;
          leftCount++;
        } else {
          rightR += r;
          rightG += g;
          rightB += b;
          rightCount++;
        }

        if (x >= 4 && x <= 11 && y >= 2 && y <= 6) {
          centerR += r;
          centerG += g;
          centerB += b;
          centerCount++;
        }
      }
    }

    const avgLeftR = Math.round(leftR / (leftCount || 1));
    const avgLeftG = Math.round(leftG / (leftCount || 1));
    const avgLeftB = Math.round(leftB / (leftCount || 1));

    const avgRightR = Math.round(rightR / (rightCount || 1));
    const avgRightG = Math.round(rightG / (rightCount || 1));
    const avgRightB = Math.round(rightB / (rightCount || 1));

    const avgCenterR = Math.round(centerR / (centerCount || 1));
    const avgCenterG = Math.round(centerG / (centerCount || 1));
    const avgCenterB = Math.round(centerB / (centerCount || 1));

    const primary = toClampedRgba(avgLeftR, avgLeftR ? avgLeftG : avgLeftG, avgLeftB, 0.32);
    const secondary = toClampedRgba(avgRightR, avgRightG, avgRightB, 0.36);
    const accent = toClampedRgba(avgCenterR, avgCenterG, avgCenterB, 0.22);

    return {
      primary,
      secondary,
      accent,
      isDynamic: true,
    };
  } catch {
    return null;
  }
}

/**
 * Hook to sample video frames at low frequency (4–5 fps) into a 16x9 canvas
 * to generate dynamic, ambient background glow.
 * Gracefully falls back to KrewPlay signature cinema colors on CORS taint or YouTube iframe.
 */
export function useAmbientLighting(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  options: UseAmbientLightingOptions
): AmbientColors {
  const { isEnabled, sampleIntervalMs = 200 } = options;
  const [colors, setColors] = useState<AmbientColors>(SIGNATURE_CINEMA_COLORS);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const crossOriginBlockedRef = useRef<boolean>(false);
  const lastSourceRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isEnabled) {
      setColors(SIGNATURE_CINEMA_COLORS);
      return;
    }

    // Check for prefers-reduced-motion: if enabled, avoid rapid dynamic updates
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setColors(SIGNATURE_CINEMA_COLORS);
      return;
    }

    // Lazy instantiate offscreen canvas once
    if (!canvasRef.current && typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 16;
      c.height = 9;
      canvasRef.current = c;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      ctx = null;
    }

    const sampleFrame = () => {
      const video = videoRef.current;

      // If no video or cross-origin blocked, preserve signature cinema lighting
      if (!video || crossOriginBlockedRef.current || !ctx) {
        return;
      }

      // Detect source change to reset CORS block if user switched movie
      const currentSrc = video.currentSrc || video.src || '';
      if (currentSrc && currentSrc !== lastSourceRef.current) {
        lastSourceRef.current = currentSrc;
        crossOriginBlockedRef.current = false;
      }

      // Only sample when video has loaded dimensions and is playable
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      try {
        ctx.drawImage(video, 0, 0, 16, 9);
        const extracted = extractFrameColors(ctx, 16, 9);
        if (extracted) {
          setColors(extracted);
        } else {
          crossOriginBlockedRef.current = true;
          setColors(SIGNATURE_CINEMA_COLORS);
        }
      } catch {
        // Cross-origin taint or canvas read restriction
        crossOriginBlockedRef.current = true;
        setColors(SIGNATURE_CINEMA_COLORS);
      }
    };

    // Run first sample immediately
    sampleFrame();

    const interval = setInterval(sampleFrame, sampleIntervalMs);

    return () => {
      clearInterval(interval);
    };
  }, [isEnabled, sampleIntervalMs, videoRef]);

  return colors;
}
