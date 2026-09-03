import { describe, it, expect } from 'vitest';
import { VideoWorker } from './video.worker.js';
import path from 'path';
import fs from 'fs';

describe('VideoWorker Backend Pipeline', () => {
  it('validates missing manifest or empty directory cleanly', () => {
    const isValid = VideoWorker.validateProcessingOutput('/invalid/path/manifest.mpd', '/invalid/dir', []);
    expect(isValid).toBe(false);
  });

  it('validates complete generated DASH manifest and rendition files', () => {
    const tmpDir = path.join(process.cwd(), 'scratch_test_worker');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

    const manifestPath = path.join(tmpDir, 'manifest.mpd');
    fs.writeFileSync(manifestPath, '<MPD></MPD>', 'utf-8');

    const rendDir = path.join(tmpDir, '360p');
    if (!fs.existsSync(rendDir)) fs.mkdirSync(rendDir, { recursive: true });
    fs.writeFileSync(path.join(rendDir, 'stream.mp4'), 'dummy-video-data', 'utf-8');

    const isValid = VideoWorker.validateProcessingOutput(manifestPath, tmpDir, [
      { resolution: '360p', url: '/storage/360p/stream.mp4' },
    ]);

    expect(isValid).toBe(true);

    // Clean up temporary test directory
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
