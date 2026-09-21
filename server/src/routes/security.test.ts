import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { app } from '../server.js';
import { initDb } from '../config/db.js';
import { AuthService } from '../services/auth.service.js';
import { MovieRepository } from '../repositories/movie.repository.js';
import { StorageService } from '../services/storage.service.js';
import { generateRoomCode, activeRooms } from '../sockets/room.socket.js';

describe('Phase 7A: Security Hardening & Authorization Test Suite', { timeout: 30000 }, () => {
  let userAToken: string;
  let userBToken: string;
  let userBId: string;

  beforeAll(async () => {
    await initDb();

    // Create User A
    const userA = await AuthService.register(
      `test_user_a_${Date.now()}`,
      `user_a_${Date.now()}@example.com`,
      'password123'
    );
    userAToken = userA.token;

    // Create User B
    const userB = await AuthService.register(
      `test_user_b_${Date.now()}`,
      `user_b_${Date.now()}@example.com`,
      'password123'
    );
    userBToken = userB.token;
    userBId = userB.user.id;
  }, 30000);

  describe('1. Movie Mutation Authentication', () => {
    it('rejects unauthenticated POST /api/movies/upload with 401', async () => {
      const res = await request(app)
        .post('/api/movies/upload')
        .attach('video', Buffer.from('dummy video data'), 'video.mp4');

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/token required/i);
    });

    it('rejects unauthenticated POST /api/movies/:id/subtitles with 401', async () => {
      const res = await request(app)
        .post('/api/movies/mov_test123/subtitles')
        .attach('subtitle', Buffer.from('WEBVTT\n\n00:00.000 --> 00:05.000\nHello'), 'en.vtt');

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/token required/i);
    });

    it('rejects unauthenticated DELETE /api/movies/:id with 401', async () => {
      const res = await request(app).delete('/api/movies/mov_test123');

      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/token required/i);
    });
  });

  describe('2. Movie Ownership & Authorization', () => {
    let movieBId: string;

    it('creates a movie with authenticated user stored as creator', async () => {
      const res = await request(app)
        .post('/api/movies/upload')
        .set('Authorization', `Bearer ${userBToken}`)
        .field('title', 'User B Movie')
        .attach('video', Buffer.from('mock video bytes'), 'movieB.mp4');

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      movieBId = res.body.id;

      const record = await MovieRepository.findById(movieBId);
      expect(record).not.toBeNull();
      expect(record?.user_id).toBe(userBId);
    });

    it('prevents User A from deleting User B movie (403 Forbidden)', async () => {
      const res = await request(app)
        .delete(`/api/movies/${movieBId}`)
        .set('Authorization', `Bearer ${userAToken}`);

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/permission to delete/i);

      // Verify movie still exists
      const record = await MovieRepository.findById(movieBId);
      expect(record).not.toBeNull();
    });

    it('prevents User A from adding subtitles to User B movie (403 Forbidden)', async () => {
      const vttContent = 'WEBVTT\n\n00:00.000 --> 00:05.000\nUnauthorized Subtitle';
      const res = await request(app)
        .post(`/api/movies/${movieBId}/subtitles`)
        .set('Authorization', `Bearer ${userAToken}`)
        .attach('subtitle', Buffer.from(vttContent), 'es.vtt');

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/permission to add subtitles/i);
    });

    it('allows User B to add subtitles to their own movie (201 Created)', async () => {
      const vttContent = 'WEBVTT\n\n00:00.000 --> 00:05.000\nAuthorized Subtitle';
      const res = await request(app)
        .post(`/api/movies/${movieBId}/subtitles`)
        .set('Authorization', `Bearer ${userBToken}`)
        .attach('subtitle', Buffer.from(vttContent), 'fr.vtt');

      expect(res.status).toBe(201);
      expect(res.body.subtitle).toBeDefined();
      expect(res.body.subtitle.language).toBe('fr');
    });

    it('allows User B to delete their own movie and safely unlinks storage files (200 OK)', async () => {
      // Ensure test files exist in storage
      const storageDir = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');
      const movieFolder = path.join(storageDir, movieBId);
      fs.mkdirSync(movieFolder, { recursive: true });
      fs.writeFileSync(path.join(movieFolder, 'manifest.mpd'), '<MPD></MPD>');

      const res = await request(app)
        .delete(`/api/movies/${movieBId}`)
        .set('Authorization', `Bearer ${userBToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/deleted successfully/i);

      // Verify DB record is gone
      const record = await MovieRepository.findById(movieBId);
      expect(record).toBeNull();

      // Verify storage folder is deleted
      expect(fs.existsSync(movieFolder)).toBe(false);
    });

    afterAll(async () => {
      if (movieBId) {
        try {
          await MovieRepository.delete(movieBId);
          await StorageService.deleteMovieFiles(movieBId);
        } catch {}
      }
    });
  });

  describe('3. Storage Deletion Path Traversal Safety', () => {
    it('blocks directory traversal attempts in StorageService.deleteMovieFiles', async () => {
      await expect(StorageService.deleteMovieFiles('../outside')).rejects.toThrow(/Invalid movie ID/);
      await expect(StorageService.deleteMovieFiles('../../etc')).rejects.toThrow(/Invalid movie ID/);
      await expect(StorageService.deleteMovieFiles('test/nested/id')).rejects.toThrow(/Invalid movie ID/);
    });
  });

  describe('4. Cryptographic Room Code Generation', () => {
    it('generates 6-character uppercase alphanumeric codes using crypto randomness', () => {
      const codes = new Set<string>();
      for (let i = 0; i < 50; i++) {
        const code = generateRoomCode();
        expect(code).toHaveLength(6);
        expect(code).toMatch(/^[A-Z0-9]{6}$/);
        codes.add(code);
      }
      // With 50 generations from 36^6 possibilities, collision probability is virtually 0
      expect(codes.size).toBe(50);
    });
  });

  describe('5. Upload Validation & Security', () => {
    it('rejects non-video file uploads via Multer fileFilter', async () => {
      const res = await request(app)
        .post('/api/movies/upload')
        .set('Authorization', `Bearer ${userAToken}`)
        .field('title', 'Invalid File Test')
        .attach('video', Buffer.from('malicious binary'), 'exploit.exe');

      expect(res.status).toBe(500); // Multer error intercepted by Express error handler
      expect(res.body.message).toMatch(/Invalid video file format/i);
    });
  });

  describe('6. Login Rate Limiting', () => {
    it('enforces rate limiting on POST /api/auth/login (returns 429)', async () => {
      let hitRateLimit = false;
      for (let i = 0; i < 35; i++) {
        const res = await request(app)
          .post('/api/auth/login')
          .send({ username: 'non_existent_user', password: 'wrongpassword' });

        if (res.status === 429) {
          hitRateLimit = true;
          expect(res.body.message).toMatch(/Too many login attempts/i);
          break;
        }
      }
      expect(hitRateLimit).toBe(true);
    }, 45000);
  });

  describe('7. Complete Movie Deletion & Active Room Safety (DELETE-1 to DELETE-13)', () => {
    let movieOwnedByA: string;
    let movieOwnedByB: string;
    const movieBTitle = `Ephemeral Test Movie B ${Date.now()}`;
    let movieFolderA: string;
    let movieFolderB: string;
    const storageDir = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');

    beforeAll(async () => {
      // 1. Setup Movie A owned by User A
      movieOwnedByA = `mov_test_a_${Date.now()}`;
      await MovieRepository.create({
        id: movieOwnedByA,
        title: 'Movie A For Deletion',
        videoUrl: `/storage/${movieOwnedByA}.mp4`,
        fileSize: 1024,
        userId: userBId ? 'different_user' : 'other_user', // intentionally different from user B
      });
      // Set creator to userA explicitly
      await MovieRepository.create({
        id: `temp_${movieOwnedByA}`,
        title: 'Temp',
        videoUrl: 'temp',
      });
      await MovieRepository.delete(`temp_${movieOwnedByA}`);

      // Re-create movieOwnedByA with User A as owner
      await MovieRepository.delete(movieOwnedByA);
      // Create user A movie record
      const createdA = await request(app)
        .post('/api/movies/upload')
        .set('Authorization', `Bearer ${userAToken}`)
        .field('title', 'Movie A Owner User A')
        .attach('video', Buffer.from('mock video data A'), 'movieA.mp4');
      movieOwnedByA = createdA.body.id;

      // Create dummy storage artifacts for Movie A (manifest, rendition, segment, subtitle)
      movieFolderA = path.join(storageDir, movieOwnedByA);
      fs.mkdirSync(path.join(movieFolderA, '1080p'), { recursive: true });
      fs.mkdirSync(path.join(movieFolderA, 'subtitles'), { recursive: true });
      fs.writeFileSync(path.join(movieFolderA, 'manifest.mpd'), '<MPD>test</MPD>');
      fs.writeFileSync(path.join(movieFolderA, '1080p', 'chunk-001.m4s'), 'segment_data');
      fs.writeFileSync(path.join(movieFolderA, 'subtitles', 'en.vtt'), 'WEBVTT');
      fs.writeFileSync(path.join(storageDir, `${movieOwnedByA}.mp4`), 'source_data');

      // 2. Setup Movie B owned by User B
      const createdB = await request(app)
        .post('/api/movies/upload')
        .set('Authorization', `Bearer ${userBToken}`)
        .field('title', movieBTitle)
        .attach('video', Buffer.from('mock video data B'), 'movieB.mp4');
      movieOwnedByB = createdB.body.id;

      movieFolderB = path.join(storageDir, movieOwnedByB);
      fs.mkdirSync(path.join(movieFolderB, '720p'), { recursive: true });
      fs.writeFileSync(path.join(movieFolderB, 'manifest.mpd'), '<MPD>test B</MPD>');
      fs.writeFileSync(path.join(movieFolderB, '720p', 'chunk-001.m4s'), 'segment_data B');
      fs.writeFileSync(path.join(storageDir, `${movieOwnedByB}.mp4`), 'source_data B');
    }, 30000);

    afterAll(async () => {
      // Guaranteed cleanup of test movies
      if (movieOwnedByA) {
        try {
          await MovieRepository.delete(movieOwnedByA);
          await StorageService.deleteMovieFiles(movieOwnedByA);
        } catch {}
      }
      if (movieOwnedByB) {
        try {
          await MovieRepository.delete(movieOwnedByB);
          await StorageService.deleteMovieFiles(movieOwnedByB);
        } catch {}
      }
    });

    it('DELETE-1: rejects unauthenticated delete with 401', async () => {
      const res = await request(app).delete(`/api/movies/${movieOwnedByA}`);
      expect(res.status).toBe(401);
      expect(res.body.message).toMatch(/token required/i);
    });

    it('DELETE-2: returns 404 for invalid/non-existent movie ID', async () => {
      const res = await request(app)
        .delete('/api/movies/mov_non_existent_99999')
        .set('Authorization', `Bearer ${userAToken}`);
      expect(res.status).toBe(404);
      expect(res.body.message).toMatch(/not found/i);
    });

    it('DELETE-3: prevents User B from deleting User A movie (403 Forbidden)', async () => {
      const res = await request(app)
        .delete(`/api/movies/${movieOwnedByA}`)
        .set('Authorization', `Bearer ${userBToken}`);
      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/permission to delete/i);

      // Verify Movie A is still in DB and on disk
      const record = await MovieRepository.findById(movieOwnedByA);
      expect(record).not.toBeNull();
      expect(fs.existsSync(movieFolderA)).toBe(true);
    });

    it('DELETE-13: active-room safety blocks deletion with 409 Conflict when movie is playing in a room', async () => {
      const activeCode = 'ACTVRM';
      // Register an active room with movieOwnedByA and a connected watcher
      activeRooms.set(activeCode, {
        code: activeCode,
        hostUserId: 'host_123',
        hostSocketId: 'sock_host',
        movieMeta: {
          movieId: movieOwnedByA,
          movieName: 'Movie A Owner User A',
        },
        participants: [
          {
            id: 'participant_1',
            socketId: 'sock_watcher',
            name: 'Active Watcher',
            isHost: false,
            connected: true,
          },
        ],
        isLocked: false,
        createdAt: Date.now(),
        playerState: {
          stateVersion: 1,
          isPlaying: true,
          position: 120,
          playbackRate: 1.0,
          serverTime: Date.now(),
          movieId: movieOwnedByA,
        },
      });

      // Owner User A tries to delete while room is active
      const res = await request(app)
        .delete(`/api/movies/${movieOwnedByA}`)
        .set('Authorization', `Bearer ${userAToken}`);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('MOVIE_IN_ACTIVE_ROOM');
      expect(res.body.message).toBe(
        'This movie is currently being watched in one or more rooms. Leave those rooms or change the movie before deleting it.'
      );

      // Clean up test active room
      activeRooms.delete(activeCode);
    });

    it('DELETE-4 to DELETE-11: owner deletes movie -> removes from DB, original S3/disk files, manifest, renditions, segments, subtitles', async () => {
      const res = await request(app)
        .delete(`/api/movies/${movieOwnedByA}`)
        .set('Authorization', `Bearer ${userAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/deleted successfully/i);

      // DELETE-5: Movie disappears from GET /api/movies
      const listRes = await request(app).get('/api/movies');
      expect(listRes.status).toBe(200);
      const existsInList = listRes.body.some((m: any) => m.id === movieOwnedByA);
      expect(existsInList).toBe(false);

      // DELETE-6: Movie record removed from Turso DB
      const record = await MovieRepository.findById(movieOwnedByA);
      expect(record).toBeNull();

      // DELETE-7: Original storage object removed
      expect(fs.existsSync(path.join(storageDir, `${movieOwnedByA}.mp4`))).toBe(false);

      // DELETE-8: DASH manifest removed
      expect(fs.existsSync(path.join(movieFolderA, 'manifest.mpd'))).toBe(false);

      // DELETE-9: All DASH segments/renditions removed
      expect(fs.existsSync(path.join(movieFolderA, '1080p'))).toBe(false);

      // DELETE-10: Subtitle objects removed
      expect(fs.existsSync(path.join(movieFolderA, 'subtitles'))).toBe(false);

      // DELETE-11: No orphaned movie objects remain
      expect(fs.existsSync(movieFolderA)).toBe(false);
    });

    it('DELETE-12: other movies remain completely untouched', async () => {
      // Verify Movie B still exists in database
      const recordB = await MovieRepository.findById(movieOwnedByB);
      expect(recordB).not.toBeNull();
      expect(recordB?.title).toBe(movieBTitle);

      // Verify Movie B storage files are 100% intact
      expect(fs.existsSync(path.join(storageDir, `${movieOwnedByB}.mp4`))).toBe(true);
      expect(fs.existsSync(path.join(movieFolderB, 'manifest.mpd'))).toBe(true);
      expect(fs.existsSync(path.join(movieFolderB, '720p', 'chunk-001.m4s'))).toBe(true);

      // Clean up Movie B
      await request(app)
        .delete(`/api/movies/${movieOwnedByB}`)
        .set('Authorization', `Bearer ${userBToken}`);
    });
  });
});
