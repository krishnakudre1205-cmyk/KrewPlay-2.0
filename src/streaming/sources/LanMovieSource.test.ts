import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from './MovieSourceFactory';
import { LanMovieSource } from './LanMovieSource';

describe('LanMovieSource (Stream from My PC)', () => {
  it('creates a lan source through the factory', () => {
    const source = MovieSourceFactory.createSource({
      id: 'lan_abc',
      title: 'Alpha Movie',
      sourceType: 'lan',
      sourceUrl: 'http://192.168.1.5:6789/stream/abc?token=tok',
    });

    expect(source).toBeInstanceOf(LanMovieSource);
    expect(source.getSourceType()).toBe('lan');
    expect(source.getTitle()).toBe('Alpha Movie');
    expect(source.getId()).toBe('lan_abc');
    expect(source.getInitialPlayableUrl()).toBe('http://192.168.1.5:6789/stream/abc?token=tok');
    expect(source.getRepresentations()).toHaveLength(1);
    expect(source.getRepresentations()[0].resolution).toBe('original');
  });

  it('keeps subtitles and audio tracks passed by the factory', () => {
    const source = MovieSourceFactory.createSource({
      id: 'lan_sub',
      title: 'Movie With Subs',
      sourceType: 'lan',
      sourceUrl: 'http://192.168.1.5:6789/stream/abc?token=tok',
      subtitles: [{ id: 'en', label: 'English', language: 'en', src: 'http://192.168.1.5:6789/sub.vtt' }],
      audioTracks: [{ id: 'a1', label: 'English', language: 'en' }],
    });

    expect(source.getSubtitles()).toHaveLength(1);
    expect(source.getAudioTracks()).toHaveLength(1);
  });
});
