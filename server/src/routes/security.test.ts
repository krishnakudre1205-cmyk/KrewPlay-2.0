import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { app } from '../server.js';
import { initDb } from '../config/db.js';
import { AuthService } from '../services/auth.service.js';
import { MovieRepository } from '../repositories/movie.repository.js';
import { StorageService } from '../services/storage.service.js';
import { generateRoomCode } from '../sockets/room.socket.js';

describe('Phase 7A: Security Hardening & Authorization Test Suite', () => {
  let userAToken: string;
  let userBToken: string;
  let userAId: string;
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
    userAId = userA.user.id;

    // Create User B
    const userB = await AuthService.register(
      `test_user_b_${Date.now()}`,
      `user_b_${Date.now()}@example.com`,
      'password123'
    );
    userBToken = userB.token;
    userBId = userB.user.id;
  });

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
    });
  });
});
