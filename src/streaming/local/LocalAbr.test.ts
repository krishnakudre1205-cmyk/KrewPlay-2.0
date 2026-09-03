import { describe, it, expect, vi } from 'vitest';
import { LocalCapabilities } from './LocalCapabilities';
import { LocalManifestBuilder } from './LocalManifestBuilder';
import { LocalRepresentationStore } from './LocalRepresentationStore';
import { LocalTranscoder } from './LocalTranscoder';
import { LocalAbrPreparationManager } from './LocalAbrPreparationManager';
import { LocalFileSource } from '../sources/LocalFileSource';

vi.mock('@ffmpeg/ffmpeg', () => {
  return {
    FFmpeg: class {
      on() {}
      async load() {}
      async writeFile() {}
      async exec() {}
      async readFile() {
        return new Uint8Array([0, 0, 0, 1, 104, 105]);
      }
      async deleteFile() {}
      terminate() {}
    },
  };
});

vi.mock('@ffmpeg/util', () => {
  return {
    fetchFile: async () => new Uint8Array([1, 2, 3]),
  };
});

describe('Phase B: Real Local File Progressive ABR Engine', () => {
  it('detects system & browser capabilities correctly', () => {
    const report = LocalCapabilities.inspect();
    expect(typeof report.webWorker).toBe('boolean');
    expect(typeof report.webAssembly).toBe('boolean');
    expect(typeof report.deviceMemoryGb).toBe('number');
  });

  it('calculates representation ladder and strictly PREVENTS upscaling', () => {
    // 720p Source Input
    const ladder720 = LocalManifestBuilder.calculateRepresentationLadder({ width: 1280, height: 720, durationSec: 120 });
    expect(ladder720.length).toBe(3);
    expect(ladder720.map((l) => l.resolution)).toEqual(['360p', '480p', '720p']);
    expect(ladder720.some((l) => l.resolution === '1080p')).toBe(false); // NO 1080p upscaling!

    // 480p Source Input
    const ladder480 = LocalManifestBuilder.calculateRepresentationLadder({ width: 854, height: 480, durationSec: 120 });
    expect(ladder480.length).toBe(2);
    expect(ladder480.map((l) => l.resolution)).toEqual(['360p', '480p']);

    // 1080p Source Input
    const ladder1080 = LocalManifestBuilder.calculateRepresentationLadder({ width: 1920, height: 1080, durationSec: 120 });
    expect(ladder1080.length).toBe(4);
    expect(ladder1080.map((l) => l.resolution)).toEqual(['360p', '480p', '720p', '1080p']);
  });

  it('stores and retrieves rendition chunks in LocalRepresentationStore', async () => {
    const store = new LocalRepresentationStore();
    const chunk = new Uint8Array([1, 2, 3, 4]);
    
    await store.saveChunk('r1', chunk);
    store.finalizeRendition({
      id: 'r1',
      resolution: '480p',
      bitrate: 1200000,
      sizeBytes: 4,
      isComplete: true,
    });

    const renditions = store.listRenditions();
    expect(renditions.length).toBe(1);
    expect(renditions[0].resolution).toBe('480p');

    const blob = store.getRenditionBlob('r1');
    expect(blob).not.toBeNull();

    store.cleanupAll();
    expect(store.listRenditions().length).toBe(0);
  });

  it('supports transcoder cancellation releasing resources', async () => {
    const transcoder = new LocalTranscoder();
    const mockFile = new File(['data'], 'video.mp4', { type: 'video/mp4' });
    const ladder = LocalManifestBuilder.calculateRepresentationLadder({ width: 1920, height: 1080, durationSec: 100 });

    transcoder.cancel();
    const onRenditionReady = vi.fn();

    await transcoder.startProgressiveTranscode(mockFile, ladder, { onRenditionReady });

    expect(onRenditionReady).not.toHaveBeenCalled();
  });

  it('manages local file ABR preparation lifecycle and handles fallback gracefully', () => {
    const mockFile = new File(['dummy-video'], 'test_movie.mp4', { type: 'video/mp4' });
    const source = new LocalFileSource('source1', mockFile);
    const manager = new LocalAbrPreparationManager();

    expect(manager.getState().status).toBe('original_active');

    // Prepare with 720p meta
    manager.prepareLocalFile(source, { width: 1280, height: 720, durationSec: 300 });

    // Initial state or progressive ready state
    const state = manager.getState();
    expect(state.statusText).toBeDefined();

    manager.cancel();
    expect(manager.getState().status).toBe('cancelled');
  });
});
