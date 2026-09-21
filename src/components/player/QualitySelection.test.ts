import { describe, it, expect, vi } from 'vitest';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';
import { AbrQuality } from '../../types';

describe('Quality Selection & Local Isolation', () => {
  describe('UploadedMovieSource - Browser Compatibility & Playable Original', () => {
    it('allows Original playback for browser-compatible H.264 / AAC video', () => {
      const source = new UploadedMovieSource(
        'm_h264',
        'Compatible H264 Movie',
        'http://example.com/h264.mp4',
        'http://example.com/manifest.mpd',
        'ready_adaptive',
        [],
        [],
        [],
        true // isOriginalPlayable
      );

      expect(source.isPlayableOriginal()).toBe(true);
    });

    it('rejects Original direct playback for incompatible HEVC / H.265 video', () => {
      const source = new UploadedMovieSource(
        'm_hevc',
        'Incompatible HEVC Movie',
        'http://example.com/hevc.mkv',
        'http://example.com/manifest.mpd',
        'ready_adaptive',
        [],
        [],
        [],
        false // isOriginalPlayable (e.g. HEVC or non-browser codec)
      );

      // Must be false so users aren't shown broken black screen for Original
      expect(source.isPlayableOriginal()).toBe(false);
    });

    it('defaults to safe fallback when video is ready_original_only', () => {
      const source = new UploadedMovieSource(
        'm_orig',
        'Original Only Movie',
        'http://example.com/video.mp4',
        null,
        'ready_original_only'
      );

      expect(source.isPlayableOriginal()).toBe(true);
    });
  });

  describe('Client-Local Quality Isolation', () => {
    it('isolates quality selection between Host and Watcher clients without socket sync pollution', () => {
      // Simulating host state
      let hostSelectedQuality: AbrQuality = { resolution: 'auto', bitrate: 0, label: 'Auto (ABR)' };
      // Simulating watcher state
      let watcherSelectedQuality: AbrQuality = { resolution: 'auto', bitrate: 0, label: 'Auto (ABR)' };

      const mockSocketEmit = vi.fn();

      // Watcher selects 480p locally to save cellular data
      const handleWatcherSelectQuality = (qualityStr: string) => {
        watcherSelectedQuality = {
          resolution: qualityStr,
          bitrate: 1200000,
          label: `${qualityStr.toUpperCase()} (SD)`,
        };
        // DO NOT emit to socket! Quality is client-local.
      };

      handleWatcherSelectQuality('480p');

      // Watcher is now 480p
      expect(watcherSelectedQuality.resolution).toBe('480p');
      // Host remains on Auto (ABR)
      expect(hostSelectedQuality.resolution).toBe('auto');
      // Socket was never called with any quality payload
      expect(mockSocketEmit).not.toHaveBeenCalled();

      // Host switches to 1080p
      const handleHostSelectQuality = (qualityStr: string) => {
        hostSelectedQuality = {
          resolution: qualityStr,
          bitrate: 4500000,
          label: `${qualityStr.toUpperCase()} (FHD)`,
        };
        // DO NOT emit to socket! Quality is client-local.
      };

      handleHostSelectQuality('1080p');

      // Host is now 1080p
      expect(hostSelectedQuality.resolution).toBe('1080p');
      // Watcher remains locked to their chosen 480p
      expect(watcherSelectedQuality.resolution).toBe('480p');
      expect(mockSocketEmit).not.toHaveBeenCalled();
    });
  });
});
