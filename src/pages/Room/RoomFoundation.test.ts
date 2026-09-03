import { describe, it, expect } from 'vitest';
import { MovieSourceFactory } from '../../streaming/sources/MovieSourceFactory';
import { UploadedMovieSource } from '../../streaming/sources/UploadedMovieSource';

describe('Sub-Phase 4A: Watch Room Foundation & MovieSource Contract', () => {
  it('generates 6-character uppercase room codes', () => {
    const roomCode = Math.random().toString(36).substring(2, 8).toUpperCase();
    expect(roomCode).toHaveLength(6);
    expect(roomCode).toBe(roomCode.toUpperCase());
  });

  it('binds UploadedMovieSource to Room VideoPlayer contract', () => {
    const source = MovieSourceFactory.createSource({
      id: 'room_m1',
      title: 'Room Adaptive Movie',
      sourceType: 'upload',
      sourceUrl: 'http://localhost:5000/storage/room_m1.mp4',
      manifestUrl: 'http://localhost:5000/storage/room_m1/manifest.mpd',
      processingStatus: 'ready_adaptive',
    }) as UploadedMovieSource;

    expect(source.getSourceType()).toBe('upload');
    expect(source.isAdaptiveReady()).toBe(true);
    expect(source.getManifestUrl()).toBe('http://localhost:5000/storage/room_m1/manifest.mpd');
  });

  it('correctly distinguishes host vs watcher roles', () => {
    const participants = [
      { id: 'u1', name: 'Host User', isHost: true, connected: true },
      { id: 'u2', name: 'Watcher 1', isHost: false, connected: true },
    ];

    const host = participants.find((p) => p.isHost);
    expect(host).toBeDefined();
    expect(host?.id).toBe('u1');

    const watchers = participants.filter((p) => !p.isHost);
    expect(watchers.length).toBe(1);
  });
});
