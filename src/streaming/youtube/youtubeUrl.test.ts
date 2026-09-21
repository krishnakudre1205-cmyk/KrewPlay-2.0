import { describe, it, expect } from 'vitest';
import {
  parseYouTubeUrl,
  isValidYouTubeVideoId,
  isYouTubeUrl,
  parseYouTubeTimestamp,
} from './youtubeUrl';

describe('YouTube URL Parser & Validator', () => {
  const VALID_ID = 'M7lc1UVf-VE';

  describe('isValidYouTubeVideoId', () => {
    it('validates 11-character alphanumeric IDs with hyphens and underscores', () => {
      expect(isValidYouTubeVideoId('M7lc1UVf-VE')).toBe(true);
      expect(isValidYouTubeVideoId('dQw4w9WgXcQ')).toBe(true);
      expect(isValidYouTubeVideoId('jNQXAC9IVRw')).toBe(true);
      expect(isValidYouTubeVideoId('_1234567890')).toBe(true);
      expect(isValidYouTubeVideoId('abcdefghijk')).toBe(true);
    });

    it('rejects invalid video IDs', () => {
      expect(isValidYouTubeVideoId('')).toBe(false);
      expect(isValidYouTubeVideoId('too_short')).toBe(false);
      expect(isValidYouTubeVideoId('way_too_long_123456789')).toBe(false);
      expect(isValidYouTubeVideoId('has spaces ')).toBe(false);
      expect(isValidYouTubeVideoId('special!@#$%')).toBe(false);
      expect(isValidYouTubeVideoId(null as any)).toBe(false);
    });
  });

  describe('parseYouTubeTimestamp', () => {
    it('parses pure numeric seconds', () => {
      expect(parseYouTubeTimestamp('120')).toBe(120);
      expect(parseYouTubeTimestamp('0')).toBe(0);
      expect(parseYouTubeTimestamp('3600')).toBe(3600);
    });

    it('parses formatted durations (h, m, s)', () => {
      expect(parseYouTubeTimestamp('1m30s')).toBe(90);
      expect(parseYouTubeTimestamp('2m')).toBe(120);
      expect(parseYouTubeTimestamp('45s')).toBe(45);
      expect(parseYouTubeTimestamp('1h2m30s')).toBe(3750);
    });

    it('returns undefined for invalid or missing timestamps', () => {
      expect(parseYouTubeTimestamp('')).toBeUndefined();
      expect(parseYouTubeTimestamp('invalid')).toBeUndefined();
      expect(parseYouTubeTimestamp(null)).toBeUndefined();
    });
  });

  describe('parseYouTubeUrl', () => {
    it('parses standard youtube.com/watch URLs', () => {
      const info = parseYouTubeUrl(`https://www.youtube.com/watch?v=${VALID_ID}`);
      expect(info).not.toBeNull();
      expect(info?.videoId).toBe(VALID_ID);
      expect(info?.cleanUrl).toBe(`https://www.youtube.com/watch?v=${VALID_ID}`);
    });

    it('parses URLs without https:// protocol prefix', () => {
      const info = parseYouTubeUrl(`youtube.com/watch?v=${VALID_ID}`);
      expect(info?.videoId).toBe(VALID_ID);
    });

    it('parses shortened youtu.be URLs', () => {
      const info = parseYouTubeUrl(`https://youtu.be/${VALID_ID}`);
      expect(info?.videoId).toBe(VALID_ID);
    });

    it('parses YouTube Shorts URLs', () => {
      const info = parseYouTubeUrl(`https://www.youtube.com/shorts/${VALID_ID}`);
      expect(info?.videoId).toBe(VALID_ID);
    });

    it('parses YouTube Embed URLs', () => {
      const info = parseYouTubeUrl(`https://www.youtube.com/embed/${VALID_ID}`);
      expect(info?.videoId).toBe(VALID_ID);
    });

    it('parses youtube-nocookie.com URLs', () => {
      const info = parseYouTubeUrl(`https://www.youtube-nocookie.com/embed/${VALID_ID}`);
      expect(info?.videoId).toBe(VALID_ID);
    });

    it('handles extra query parameters (&t=, &list=, &si=, ?feature=shared)', () => {
      const url = `https://www.youtube.com/watch?v=${VALID_ID}&t=90s&list=PL12345&si=abcde123&feature=shared`;
      const info = parseYouTubeUrl(url);
      expect(info?.videoId).toBe(VALID_ID);
      expect(info?.startSeconds).toBe(90);
    });

    it('handles shortened URL with query parameters', () => {
      const url = `https://youtu.be/${VALID_ID}?t=45&si=xyz`;
      const info = parseYouTubeUrl(url);
      expect(info?.videoId).toBe(VALID_ID);
      expect(info?.startSeconds).toBe(45);
    });

    it('rejects non-YouTube URLs', () => {
      expect(parseYouTubeUrl(`https://example.com/watch?v=${VALID_ID}`)).toBeNull();
      expect(parseYouTubeUrl(`https://vimeo.com/${VALID_ID}`)).toBeNull();
      expect(parseYouTubeUrl(`https://notyoutube.com/${VALID_ID}`)).toBeNull();
    });

    it('rejects malformed and invalid URLs', () => {
      expect(parseYouTubeUrl('not a url')).toBeNull();
      expect(parseYouTubeUrl('')).toBeNull();
      expect(parseYouTubeUrl('https://www.youtube.com/watch')).toBeNull();
      expect(parseYouTubeUrl('https://www.youtube.com/watch?v=short')).toBeNull();
      expect(parseYouTubeUrl('https://youtu.be/')).toBeNull();
    });
  });

  describe('isYouTubeUrl', () => {
    it('returns true for valid YouTube URLs and false otherwise', () => {
      expect(isYouTubeUrl(`https://www.youtube.com/watch?v=${VALID_ID}`)).toBe(true);
      expect(isYouTubeUrl(`https://youtu.be/${VALID_ID}`)).toBe(true);
      expect(isYouTubeUrl('https://example.com/video.mp4')).toBe(false);
      expect(isYouTubeUrl('')).toBe(false);
    });
  });
});
