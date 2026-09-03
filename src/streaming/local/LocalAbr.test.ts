import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LocalManifestBuilder } from './LocalManifestBuilder';
import { LocalTranscoder } from './LocalTranscoder';
import { LocalRepresentationStore } from './LocalRepresentationStore';
import { LocalAbrPreparationManager } from './LocalAbrPreparationManager';
import { LocalFileSource } from '../sources/LocalFileSource';

describe('Local File Progressive ABR Subsystem', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('LocalManifestBuilder (Ladder & Upscaling Rules)', () => {
    it('does not upscale 720p source to 1080p', () => {
      const ladder = LocalManifestBuilder.calculateTargetLadder({ width: 1280, height: 720 });
      const resolutions = ladder.map((l) => l.resolution);
      expect(resolutions).toContain('720p');
      expect(resolutions).toContain('480p');
      expect(resolutions).toContain('360p');
      expect(resolutions).not.toContain('1080p');
    });

    it('generates full ladder for 1080p source', () => {
      const ladder = LocalManifestBuilder.calculateTargetLadder({ width: 1920, height: 1080 });
      expect(ladder.length).toBe(4);
    });
  });

  describe('LocalTranscoder Capabilities & Fallbacks', () => {
    it('detects mobile user agent and disables WASM transcoding safely', () => {
      const transcoder = new LocalTranscoder();
      vi.spyOn(transcoder, 'isMobileDevice').mockReturnValue(true);
      expect(transcoder.canRunLocalAbr()).toBe(false);
    });

    it('handles job cancellation cleanly', () => {
      const transcoder = new LocalTranscoder();
      vi.spyOn(transcoder, 'canRunLocalAbr').mockReturnValue(true);

      const onProgress = vi.fn();
      const onComplete = vi.fn();
      const onError = vi.fn();

      transcoder.startJob(
        { jobId: 'job_1', targetResolution: '360p', width: 640, height: 360, bitrate: 600000 },
        onProgress,
        onComplete,
        onError
      );

      expect(transcoder.getStatus()).toBe('running');
      transcoder.cancelJob();
      expect(transcoder.getStatus()).toBe('cancelled');
    });
  });

  describe('LocalRepresentationStore', () => {
    it('stores and retrieves rendition metadata and chunks', async () => {
      const store = new LocalRepresentationStore();
      const rendition = LocalManifestBuilder.buildRenditionObject(
        { resolution: '360p', width: 640, height: 360, bitrate: 600000 },
        'blob:http://localhost/360p'
      );

      await store.saveRenditionMetadata(rendition);
      const renditions = await store.getRenditions();
      expect(renditions.length).toBe(1);
      expect(renditions[0].resolution).toBe('360p');

      const chunkData = new Uint8Array([1, 2, 3, 4]);
      await store.saveChunk('360p', 0, chunkData);
      const retrieved = await store.getChunk('360p', 0);
      expect(retrieved).toEqual(chunkData);

      await store.cleanup();
      expect((await store.getRenditions()).length).toBe(0);
    });
  });

  describe('LocalAbrPreparationManager & LocalFileSource Integration', () => {
    it('notifies status updates during preparation lifecycle', async () => {
      const manager = new LocalAbrPreparationManager();
      const statusCallback = vi.fn();
      manager.setStatusCallback(statusCallback);

      const mockFile = new File(['bytes'], 'sample.mp4', { type: 'video/mp4' });
      manager.startPreparation(mockFile, { width: 1920, height: 1080 });

      expect(statusCallback).toHaveBeenCalled();
      manager.cancel();
      expect(manager.getState()).toBe('cancelled');
    });

    it('preserves instant 0s delay Blob URL playback in LocalFileSource', async () => {
      const mockFile = new File(['dummy bytes'], 'test.mp4', { type: 'video/mp4' });
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:http://localhost/instant');
      globalThis.URL.revokeObjectURL = vi.fn();

      const source = new LocalFileSource({
        id: 'local_test',
        type: 'local',
        title: 'Instant Test',
        localFile: mockFile,
      });

      // Instant URL check before prepare()
      expect(source.getOriginalUrl()).toBe('blob:http://localhost/instant');

      await source.prepare();
      expect(source.getType()).toBe('local');

      source.destroy();
    });
  });
});
