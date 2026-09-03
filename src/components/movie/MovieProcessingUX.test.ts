import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';

describe('Sub-Phase 3: Movie Source UX & Processing State Integration', () => {
  it('correctly maps ready_adaptive status in UploadedMovieSource', () => {
    const source = MovieSourceFactory.createSource({
      id: 'm1',
      title: 'Adaptive Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/m1.mp4',
      manifestUrl: 'http://localhost:5000/storage/m1/manifest.mpd',
      processingStatus: 'ready_adaptive',
    }) as UploadedMovieSource;

    expect(source.isAdaptiveReady()).toBe(true);
    expect(source.getManifestUrl()).toBe('http://localhost:5000/storage/m1/manifest.mpd');
    expect(source.getInitialPlayableUrl()).toBe('http://localhost:5000/storage/m1/manifest.mpd');
  });

  it('correctly maps ready_original_only status in UploadedMovieSource for HTTP Range fallback', () => {
    const source = MovieSourceFactory.createSource({
      id: 'm2',
      title: 'Original Only Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/m2.mp4',
      manifestUrl: undefined,
      processingStatus: 'ready_original_only',
    }) as UploadedMovieSource;

    expect(source.isAdaptiveReady()).toBe(false);
    expect(source.getManifestUrl()).toBeNull();
    expect(source.getInitialPlayableUrl()).toBe('http://localhost:5000/storage/m2.mp4');
  });

  it('handles processing_failed state safely', () => {
    const source = MovieSourceFactory.createSource({
      id: 'm3',
      title: 'Failed Processing Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/m3.mp4',
      manifestUrl: undefined,
      processingStatus: 'processing_failed',
    }) as UploadedMovieSource;

    expect(source.isAdaptiveReady()).toBe(false);
    expect(source.getProcessingStatus()).toBe('processing_failed');
  });
});
