import { describe, it, expect } from 'vitest';
import { AudioTrackManager } from './AudioTrackManager';
import { AudioTrack } from '../../types';

describe('Phase 5E: AudioTrackManager Unit Tests', () => {
  it('normalizes 3-letter ISO 639-2 codes to standard code and human label', () => {
    expect(AudioTrackManager.normalizeLanguage('eng')).toEqual({ code: 'en', label: 'English' });
    expect(AudioTrackManager.normalizeLanguage('hin')).toEqual({ code: 'hi', label: 'Hindi' });
    expect(AudioTrackManager.normalizeLanguage('mar')).toEqual({ code: 'mr', label: 'Marathi' });
    expect(AudioTrackManager.normalizeLanguage('spa')).toEqual({ code: 'es', label: 'Spanish' });
    expect(AudioTrackManager.normalizeLanguage('fra')).toEqual({ code: 'fr', label: 'French' });
    expect(AudioTrackManager.normalizeLanguage('deu')).toEqual({ code: 'de', label: 'German' });
    expect(AudioTrackManager.normalizeLanguage('jpn')).toEqual({ code: 'ja', label: 'Japanese' });
  });

  it('normalizes full language names correctly', () => {
    expect(AudioTrackManager.normalizeLanguage('English')).toEqual({ code: 'en', label: 'English' });
    expect(AudioTrackManager.normalizeLanguage('hindi')).toEqual({ code: 'hi', label: 'Hindi' });
    expect(AudioTrackManager.normalizeLanguage('MARATHI')).toEqual({ code: 'mr', label: 'Marathi' });
  });

  it('handles null, undefined, or empty string gracefully', () => {
    expect(AudioTrackManager.normalizeLanguage(null)).toEqual({ code: 'und', label: 'Original' });
    expect(AudioTrackManager.normalizeLanguage(undefined)).toEqual({ code: 'und', label: 'Original' });
    expect(AudioTrackManager.normalizeLanguage('')).toEqual({ code: 'und', label: 'Original' });
  });

  it('creates clean AudioTrack with proper defaults and custom metadata', () => {
    const track = AudioTrackManager.createTrack({
      id: 'audio_en',
      language: 'eng',
      codec: 'mp4a.40.2',
      default: true,
      role: 'main',
    });

    expect(track.id).toBe('audio_en');
    expect(track.label).toBe('English');
    expect(track.language).toBe('en');
    expect(track.kind).toBe('main');
    expect(track.default).toBe(true);
    expect(track.role).toBe('main');
    expect(track.codec).toBe('mp4a.40.2');
  });

  it('filters out invalid, null, and duplicate track IDs', () => {
    const rawList: (AudioTrack | null | undefined)[] = [
      { id: '1', label: 'English', language: 'en' },
      null,
      undefined,
      { id: '1', label: 'English Duplicate', language: 'en' },
      { id: '2', label: 'Hindi', language: 'hi' },
    ];

    const filtered = AudioTrackManager.filterValidTracks(rawList);
    expect(filtered).toHaveLength(2);
    expect(filtered[0].id).toBe('1');
    expect(filtered[0].label).toBe('English');
    expect(filtered[1].id).toBe('2');
    expect(filtered[1].label).toBe('Hindi');
  });

  it('finds track by id, language, or label', () => {
    const tracks: AudioTrack[] = [
      { id: 'audio_0', label: 'English', language: 'en', default: true },
      { id: 'audio_1', label: 'Hindi', language: 'hi' },
      { id: 'audio_2', label: 'Marathi', language: 'mr' },
    ];

    expect(AudioTrackManager.findTrack(tracks, 'audio_1')?.label).toBe('Hindi');
    expect(AudioTrackManager.findTrack(tracks, 'hi')?.id).toBe('audio_1');
    expect(AudioTrackManager.findTrack(tracks, 'hin')?.id).toBe('audio_1');
    expect(AudioTrackManager.findTrack(tracks, 'Marathi')?.id).toBe('audio_2');
    expect(AudioTrackManager.findTrack(tracks, 'non_existent')).toBeUndefined();
  });

  it('does not invent phantom tracks for single-track input', () => {
    const single: AudioTrack[] = [{ id: 'audio_orig', label: 'English', language: 'en' }];
    const sanitized = AudioTrackManager.filterValidTracks(single);

    expect(sanitized).toHaveLength(1);
    expect(sanitized[0].language).toBe('en');
  });
});
