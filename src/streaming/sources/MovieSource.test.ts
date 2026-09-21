import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from './MovieSourceFactory';
import { RemoteUrlSource } from './RemoteUrlSource';
import { LocalFileSource } from './LocalFileSource';

describe('MovieSource Architecture', () => {
  it('creates UploadedMovieSource correctly via Factory', () => {
    const source = MovieSourceFactory.createSource({
      id: 'm1',
      title: 'Server Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/m1.mp4',
    });

    expect(source.getSourceType()).toBe('upload');
    expect(source.getTitle()).toBe('Server Movie');
    expect(source.getInitialPlayableUrl()).toBe('http://localhost:5000/storage/m1.mp4');
  });

  it('validates RemoteUrlSource URL syntax', () => {
    expect(RemoteUrlSource.isValidMediaUrl('https://example.com/video.mp4')).toBe(true);
    expect(RemoteUrlSource.isValidMediaUrl('http://example.com/stream')).toBe(true);
    expect(RemoteUrlSource.isValidMediaUrl('ftp://invalid.com/file.mp4')).toBe(false);
    expect(RemoteUrlSource.isValidMediaUrl('not-a-url')).toBe(false);
  });

  it('creates LocalFileSource with instant Blob URL or mock representation', () => {
    const mockFile = new File(['dummy-video-data'], 'my_local_movie.mp4', { type: 'video/mp4' });
    const source = new LocalFileSource('l1', mockFile);

    expect(source.getSourceType()).toBe('local');
    expect(source.getTitle()).toBe('my_local_movie');
    expect(source.getFile()).toBe(mockFile);
    expect(source.getRepresentations().length).toBeGreaterThan(0);
    
    source.cleanup();
  });

  it('preserves and exposes audio tracks correctly', () => {
    const audioTracks = [
      { id: 'en', label: 'English', language: 'en', default: true },
      { id: 'hi', label: 'Hindi', language: 'hi' },
    ];
    const source = MovieSourceFactory.createSource({
      id: 'm_multi',
      title: 'Multi Audio Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/multi.mp4',
      audioTracks,
    });

    expect(source.getAudioTracks()).toHaveLength(2);
    expect(source.getAudioTracks()[0].label).toBe('English');
    expect(source.getAudioTracks()[1].label).toBe('Hindi');
  });

  it('creates YouTubeSource correctly via Factory', () => {
    const source = MovieSourceFactory.createSource({
      id: 'yt_1',
      title: 'YouTube Test',
      sourceType: 'youtube',
      videoId: 'M7lc1UVf-VE',
      originalUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
    });

    expect(source.getSourceType()).toBe('youtube');
    expect(source.getTitle()).toBe('YouTube Test');
    expect(source.getInitialPlayableUrl()).toBe('https://www.youtube.com/watch?v=M7lc1UVf-VE');
    expect(source.getSubtitles()).toHaveLength(0);
    expect(source.getAudioTracks()).toHaveLength(0);
  });
});
