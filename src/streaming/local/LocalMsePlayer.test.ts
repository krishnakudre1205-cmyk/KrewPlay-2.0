import { describe, it, expect, vi } from 'vitest';
import { LocalMsePlayer } from './LocalMsePlayer';
import { MovieRendition } from '../../types';

describe('Phase C: Real Local Adaptive Playback Engine (LocalMsePlayer)', () => {
  it('initializes with original rendition correctly', () => {
    const player = new LocalMsePlayer();
    const originalRendition: MovieRendition = {
      resolution: 'original',
      bitrate: 4500000,
      url: 'blob:http://localhost/orig-id',
    };

    const mockVideo = {
      src: '',
      currentTime: 0,
      paused: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLVideoElement;

    player.initialize(originalRendition, mockVideo);

    expect(player.getActiveRendition()).toEqual(originalRendition);
    expect(mockVideo.src).toBe(originalRendition.url);
  });

  it('switches representations cleanly preserving playhead currentTime', async () => {
    const player = new LocalMsePlayer();
    const originalRendition: MovieRendition = {
      resolution: 'original',
      bitrate: 4500000,
      url: 'blob:http://localhost/orig-id',
    };
    const rendition360: MovieRendition = {
      resolution: '360p',
      bitrate: 600000,
      url: 'blob:http://localhost/360p-id',
    };

    const mockVideo = {
      src: originalRendition.url,
      currentTime: 14.5, // 14.5s into playback
      paused: false,
      play: vi.fn().mockResolvedValue(undefined),
      addEventListener: (_event: string, callback: any) => {
        setTimeout(callback, 10);
      },
      removeEventListener: vi.fn(),
    } as unknown as HTMLVideoElement;

    player.initialize(originalRendition, mockVideo);
    expect(mockVideo.currentTime).toBe(14.5);

    // Perform quality switch to 360p
    const success = await player.switchRendition(rendition360, mockVideo);

    expect(success).toBe(true);
    expect(player.getActiveRendition()).toEqual(rendition360);
    expect(mockVideo.src).toBe(rendition360.url);
    expect(mockVideo.currentTime).toBe(14.5); // Playhead PRESERVED at 14.5s!
  });
});
