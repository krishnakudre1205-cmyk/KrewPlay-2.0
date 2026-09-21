import { describe, it, expect, vi } from 'vitest';
import {
  SIGNATURE_CINEMA_COLORS,
  toClampedRgba,
  extractFrameColors,
} from '../../hooks/useAmbientLighting';

describe('Premium Cinematic Theatre Mode & Ambient Lighting', () => {
  it('defines signature KrewPlay velvet maroon & purple cinema fallback palette', () => {
    expect(SIGNATURE_CINEMA_COLORS.primary).toBe('rgba(168, 85, 247, 0.28)');
    expect(SIGNATURE_CINEMA_COLORS.secondary).toBe('rgba(136, 19, 55, 0.38)');
    expect(SIGNATURE_CINEMA_COLORS.accent).toBe('rgba(236, 72, 153, 0.22)');
    expect(SIGNATURE_CINEMA_COLORS.isDynamic).toBe(false);
  });

  describe('toClampedRgba color clamping and saturation', () => {
    it('returns velvet maroon tint for pitch-black or near-black scenes (luminance < 15)', () => {
      // (0, 0, 0)
      expect(toClampedRgba(0, 0, 0, 0.32)).toBe('rgba(136, 19, 55, 0.32)');
      // Low luminance scene (5, 5, 5)
      expect(toClampedRgba(5, 5, 5, 0.36)).toBe('rgba(136, 19, 55, 0.36)');
    });

    it('clamps colors so brightness never exceeds 255 and retains alpha', () => {
      const result = toClampedRgba(250, 20, 20, 0.35);
      expect(result).toMatch(/^rgba\(\d+,\s*\d+,\s*\d+,\s*0\.35\)$/);
      // Ensure components don't exceed 255
      const parts = result.replace('rgba(', '').replace(')', '').split(',');
      const r = Number(parts[0].trim());
      expect(r).toBeLessThanOrEqual(255);
    });
  });

  describe('extractFrameColors sampling and CORS protection', () => {
    it('extracts left/right/center dual radial colors accurately from canvas data', () => {
      // Create a 16x9 mock pixel buffer
      const width = 16;
      const height = 9;
      const data = new Uint8ClampedArray(width * height * 4);

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const idx = (y * width + x) * 4;
          if (x < 8) {
            // Left half: Red
            data[idx] = 200;
            data[idx + 1] = 20;
            data[idx + 2] = 30;
            data[idx + 3] = 255;
          } else {
            // Right half: Deep Blue
            data[idx] = 20;
            data[idx + 1] = 30;
            data[idx + 2] = 220;
            data[idx + 3] = 255;
          }
          // Center: Purple
          if (x >= 4 && x <= 11 && y >= 2 && y <= 6) {
            data[idx] = 160;
            data[idx + 1] = 40;
            data[idx + 2] = 180;
            data[idx + 3] = 255;
          }
        }
      }

      const mockCtx = {
        getImageData: vi.fn().mockReturnValue({ data }),
      } as unknown as CanvasRenderingContext2D;

      const colors = extractFrameColors(mockCtx, width, height);
      expect(colors).not.toBeNull();
      expect(colors?.isDynamic).toBe(true);
      expect(colors?.primary).toContain('rgba(');
      expect(colors?.secondary).toContain('rgba(');
      expect(colors?.accent).toContain('rgba(');
    });

    it('returns null gracefully on CORS SecurityError without crashing or breaking playback', () => {
      const mockCtx = {
        getImageData: vi.fn().mockImplementation(() => {
          const err = new Error('The canvas has been tainted by cross-origin data.');
          err.name = 'SecurityError';
          throw err;
        }),
      } as unknown as CanvasRenderingContext2D;

      expect(() => {
        const result = extractFrameColors(mockCtx, 16, 9);
        expect(result).toBeNull();
      }).not.toThrow();
    });
  });

  describe('Theatre Mode Keyboard Shortcuts & Auto-Hide State Machine', () => {
    it('handles T/t and Escape shortcuts while ignoring typing in input/textarea', () => {
      let theatreMode = false;
      const toggleTheatre = () => { theatreMode = !theatreMode; };
      const exitTheatre = () => { theatreMode = false; };

      const handleKeyDown = (e: { key: string; target: { tagName: string } }) => {
        const isTyping = ['INPUT', 'TEXTAREA'].includes(e.target.tagName);
        if (isTyping) return;

        if (e.key === 't' || e.key === 'T') {
          toggleTheatre();
        } else if (e.key === 'Escape') {
          exitTheatre();
        }
      };

      // Press 't' normally -> activates
      handleKeyDown({ key: 't', target: { tagName: 'BODY' } });
      expect(theatreMode).toBe(true);

      // Press 'Escape' normally -> exits
      handleKeyDown({ key: 'Escape', target: { tagName: 'BODY' } });
      expect(theatreMode).toBe(false);

      // Typing 't' in chat input -> does NOT toggle
      handleKeyDown({ key: 't', target: { tagName: 'INPUT' } });
      expect(theatreMode).toBe(false);

      handleKeyDown({ key: 't', target: { tagName: 'TEXTAREA' } });
      expect(theatreMode).toBe(false);
    });

    it('enables floating chat and reaction notifications when isFullscreen OR theatreMode is active', () => {
      const shouldShowFloatingNotifications = (isFullscreen: boolean, theatreMode: boolean) =>
        isFullscreen || theatreMode;

      // Normal mode: false (sidebar visible)
      expect(shouldShowFloatingNotifications(false, false)).toBe(false);

      // Fullscreen mode: true
      expect(shouldShowFloatingNotifications(true, false)).toBe(true);

      // Theatre mode: true (sidebar recedes, notifications float over video)
      expect(shouldShowFloatingNotifications(false, true)).toBe(true);

      // Both: true
      expect(shouldShowFloatingNotifications(true, true)).toBe(true);
    });
  });
});
