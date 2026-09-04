import { describe, it, expect } from 'vitest';
import { VttValidator } from './vtt.validator.js';

describe('Phase 5D: VttValidator Security and Format Verification', () => {
  it('accepts valid WebVTT content and filenames', () => {
    const validVtt = `WEBVTT

00:00:01.000 --> 00:00:04.000
Welcome to KrewPlay watch party!
`;
    const res = VttValidator.validate('english.vtt', validVtt);
    expect(res.valid).toBe(true);
    expect(res.error).toBeUndefined();
  });

  it('accepts WebVTT with BOM and header comment', () => {
    const vttWithHeader = `\uFEFFWEBVTT - English Captions for Movie

1
00:00:00.500 --> 00:00:03.500
Synchronized WebVTT text cue.
`;
    const res = VttValidator.validate('hi-IN.vtt', vttWithHeader);
    expect(res.valid).toBe(true);
  });

  it('rejects non-.vtt file extensions', () => {
    const srt = `1\n00:00:01,000 --> 00:00:04,000\nHello`;
    expect(VttValidator.validate('subtitles.srt', srt).valid).toBe(false);
    expect(VttValidator.validate('subtitles.txt', 'WEBVTT').valid).toBe(false);
    expect(VttValidator.validate('subtitles.vtt.exe', 'WEBVTT').valid).toBe(false);
  });

  it('rejects path traversal attempts in filename', () => {
    expect(VttValidator.validateFilename('../evil.vtt').valid).toBe(false);
    expect(VttValidator.validateFilename('../../etc/passwd.vtt').valid).toBe(false);
    expect(VttValidator.validateFilename('sub/dir.vtt').valid).toBe(false);
    expect(VttValidator.validateFilename('sub\\dir.vtt').valid).toBe(false);
  });

  it('rejects malformed WebVTT missing WEBVTT signature header', () => {
    const malformed = `This is not a WebVTT file\n00:00:01.000 --> 00:00:04.000\nHello`;
    const res = VttValidator.validateContent(malformed);
    expect(res.valid).toBe(false);
    expect(res.error).toContain('Missing required "WEBVTT" signature header');
  });

  it('rejects empty subtitle content', () => {
    const res = VttValidator.validateContent('');
    expect(res.valid).toBe(false);
    expect(res.error).toContain('Subtitle file is empty');
  });

  it('rejects files exceeding 5MB limit', () => {
    const largeBuffer = Buffer.alloc(6 * 1024 * 1024, 'a');
    const res = VttValidator.validateContent(largeBuffer);
    expect(res.valid).toBe(false);
    expect(res.error).toContain('exceeds maximum size limit');
  });
});
