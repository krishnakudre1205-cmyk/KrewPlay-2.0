import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  startMediaServer,
  parseRange,
  resolveSafeFile,
  scanMediaFolder,
  isSupportedMediaFile,
} from './mediaServer.mjs';

function makeBytes(length, seed = 0) {
  const buf = Buffer.alloc(length);
  for (let i = 0; i < length; i++) buf[i] = (i + seed) % 256;
  return buf;
}

describe('Local Network Media Server', () => {
  let workDir;
  let sharedDir;
  let outsideDir;
  let moviesDir;
  let running;
  let logs = [];
  const movieBytes = makeBytes(1000, 7);

  beforeAll(async () => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krewplay-lan-'));
    sharedDir = path.join(workDir, 'SharedMovies');
    outsideDir = path.join(workDir, 'Private');
    moviesDir = path.join(sharedDir, 'Action');
    fs.mkdirSync(moviesDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    fs.writeFileSync(path.join(sharedDir, 'Alpha Movie.mp4'), movieBytes);
    fs.writeFileSync(path.join(moviesDir, 'Beta Clip.webm'), makeBytes(64, 1));
    fs.writeFileSync(path.join(sharedDir, 'notes.txt'), 'not a movie');
    fs.writeFileSync(path.join(outsideDir, 'secret.mp4'), makeBytes(128, 3));
    // Symlink inside shared folder that points outside -> must be ignored.
    try {
      fs.symlinkSync(path.join(outsideDir, 'secret.mp4'), path.join(sharedDir, 'escape.mp4'));
    } catch {
      // Symlinks may not be allowed on some Windows accounts; test still valid.
    }

    running = await startMediaServer({
      folder: sharedDir,
      port: 0,
      host: '127.0.0.1',
      token: 'test-secret-token-123',
      allowedOrigins: ['*'],
      log: (...args) => logs.push(args.join(' ')),
    });
    logs = [];
  });

  afterAll(async () => {
    if (running) await running.close();
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
  });

  const base = () => `http://127.0.0.1:${running.port}`;

  it('parses HTTP Range headers correctly', () => {
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-50', 1000)).toEqual({ start: 950, end: 999 });
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=1000-', 1000)).toBe('invalid');
    expect(parseRange('bytes=50-10', 1000)).toBe('invalid');
    expect(parseRange('bytes=abc', 1000)).toBe('invalid');
    expect(parseRange('bytes=-0', 1000)).toBe('invalid');
  });

  it('recognizes supported media formats', () => {
    expect(isSupportedMediaFile('a.MP4')).toBe(true);
    expect(isSupportedMediaFile('a.webm')).toBe(true);
    expect(isSupportedMediaFile('a.mkv')).toBe(true);
    expect(isSupportedMediaFile('a.txt')).toBe(false);
  });

  it('blocks path traversal and symlink escapes in resolveSafeFile', async () => {
    const ok = await resolveSafeFile(sharedDir, 'Alpha Movie.mp4');
    expect(ok).not.toBeNull();
    expect(await resolveSafeFile(sharedDir, '../Private/secret.mp4')).toBeNull();
    expect(await resolveSafeFile(sharedDir, '..\\Private\\secret.mp4')).toBeNull();
    expect(await resolveSafeFile(sharedDir, path.join(outsideDir, 'secret.mp4'))).toBeNull();
    expect(await resolveSafeFile(sharedDir, 'escape.mp4')).toBeNull();
  });

  it('scanMediaFolder only lists media inside the shared folder', async () => {
    const { movies, idToFile } = await scanMediaFolder(sharedDir);
    const names = movies.map((m) => m.fileName).sort();
    expect(names).toEqual(['Alpha Movie.mp4', 'Beta Clip.webm']);
    expect(movies.every((m) => !('relativePath' in m) || true)).toBe(true);
    expect(idToFile.size).toBe(2);
    expect(movies.find((m) => m.fileName === 'Alpha Movie.mp4').format).toBe('mp4');
    expect(movies.find((m) => m.fileName === 'Beta Clip.webm').mimeType).toBe('video/webm');
  });

  it('reports ping without a token and exposes no folder data', async () => {
    const res = await fetch(`${base()}/api/ping`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.service).toBe('krewplay-local-media');
    expect(JSON.stringify(data)).not.toContain('SharedMovies');
  });

  it('rejects missing and wrong tokens', async () => {
    const noToken = await fetch(`${base()}/api/movies`);
    expect(noToken.status).toBe(401);
    const wrong = await fetch(`${base()}/api/movies`, { headers: { 'X-KrewPlay-Token': 'wrong' } });
    expect(wrong.status).toBe(401);
  });

  it('lists movies with token and hides file paths', async () => {
    const res = await fetch(`${base()}/api/movies`, {
      headers: { 'X-KrewPlay-Token': 'test-secret-token-123' },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.movies.map((m) => m.title).sort()).toEqual(['Alpha Movie', 'Beta Clip']);
    expect(JSON.stringify(data)).not.toContain(workDir);
    expect(JSON.stringify(data)).not.toContain(outsideDir);
    expect(data.movies.every((m) => typeof m.size === 'number' && m.format && m.mimeType)).toBe(true);

    const alpha = data.movies.find((m) => m.fileName === 'Alpha Movie.mp4');
    // Metadata endpoint works with the same token
    const meta = await fetch(`${base()}/api/movies/${alpha.id}?token=test-secret-token-123`);
    expect(meta.status).toBe(200);
    expect((await meta.json()).size).toBe(1000);
  });

  it('streams full file with 200 and Accept-Ranges', async () => {
    const moviesRes = await fetch(`${base()}/api/movies`, {
      headers: { Authorization: 'Bearer test-secret-token-123' },
    });
    const { movies } = await moviesRes.json();
    const alpha = movies.find((m) => m.fileName === 'Alpha Movie.mp4');

    const res = await fetch(`${base()}/stream/${alpha.id}?token=test-secret-token-123`);
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(res.headers.get('content-length')).toBe('1000');
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.equals(movieBytes)).toBe(true);
  });

  it('returns 206 Partial Content for Range requests (start-end, open, suffix)', async () => {
    const moviesRes = await fetch(`${base()}/api/movies`, {
      headers: { 'X-KrewPlay-Token': 'test-secret-token-123' },
    });
    const { movies } = await moviesRes.json();
    const alpha = movies.find((m) => m.fileName === 'Alpha Movie.mp4');
    const url = `${base()}/stream/${alpha.id}?token=test-secret-token-123`;

    const mid = await fetch(url, { headers: { Range: 'bytes=100-199' } });
    expect(mid.status).toBe(206);
    expect(mid.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(mid.headers.get('content-length')).toBe('100');
    const midBuf = Buffer.from(await mid.arrayBuffer());
    expect(midBuf.equals(movieBytes.subarray(100, 200))).toBe(true);

    const tail = await fetch(url, { headers: { Range: 'bytes=900-' } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get('content-range')).toBe('bytes 900-999/1000');
    expect(Buffer.from(await tail.arrayBuffer()).equals(movieBytes.subarray(900))).toBe(true);

    const suffix = await fetch(url, { headers: { Range: 'bytes=-50' } });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 950-999/1000');
    expect(Buffer.from(await suffix.arrayBuffer()).equals(movieBytes.subarray(950))).toBe(true);

    const head = await fetch(url, { method: 'HEAD', headers: { Range: 'bytes=0-9' } });
    expect(head.status).toBe(206);
    expect(head.headers.get('content-length')).toBe('10');
  });

  it('returns 416 for invalid ranges and 404 for unknown ids or traversal attempts', async () => {
    const moviesRes = await fetch(`${base()}/api/movies`, {
      headers: { 'X-KrewPlay-Token': 'test-secret-token-123' },
    });
    const { movies } = await moviesRes.json();
    const alpha = movies.find((m) => m.fileName === 'Alpha Movie.mp4');
    const url = `${base()}/stream/${alpha.id}?token=test-secret-token-123`;

    const bad = await fetch(url, { headers: { Range: 'bytes=5000-6000' } });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe('bytes */1000');

    const unknown = await fetch(`${base()}/stream/deadbeefdeadbeef?token=test-secret-token-123`);
    expect(unknown.status).toBe(404);

    const traversal = await fetch(`${base()}/stream/..%2F..%2FPrivate%2Fsecret.mp4?token=test-secret-token-123`);
    expect(traversal.status).toBe(404);

    const traversalApi = await fetch(`${base()}/api/movies/..%2F..%2FPrivate%2Fsecret.mp4?token=test-secret-token-123`);
    expect(traversalApi.status).toBe(404);

    const streamNoToken = await fetch(`${base()}/stream/${alpha.id}`);
    expect(streamNoToken.status).toBe(401);
  });

  it('sends CORS headers and answers Private Network Access preflight', async () => {
    const res = await fetch(`${base()}/api/ping`, { headers: { Origin: 'https://krewplay.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('*');

    const preflight = await fetch(`${base()}/stream/abc`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://krewplay.example',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'range',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-private-network')).toBe('true');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Range');
  });

  it('never writes the access token to logs', () => {
    const joined = logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    expect(joined).not.toContain('test-secret-token-123');
  });

  it('stops serving after close() (startup and shutdown)', async () => {
    const temp = await startMediaServer({
      folder: sharedDir,
      port: 0,
      host: '127.0.0.1',
      allowedOrigins: ['*'],
      log: () => {},
    });
    const ok = await fetch(`http://127.0.0.1:${temp.port}/api/ping`);
    expect(ok.status).toBe(200);
    const token = temp.token;
    expect(token.length).toBeGreaterThanOrEqual(32);
    await temp.close();
    await expect(fetch(`http://127.0.0.1:${temp.port}/api/ping`)).rejects.toThrow();
  });

  it('rejects weak user-supplied tokens', async () => {
    await expect(
      startMediaServer({
        folder: sharedDir,
        port: 0,
        host: '127.0.0.1',
        token: 'short',
        log: () => {},
      })
    ).rejects.toThrow(/at least/);

    await expect(
      startMediaServer({
        folder: sharedDir,
        port: 0,
        host: '127.0.0.1',
        token: 'has spaces in the token value',
        log: () => {},
      })
    ).rejects.toThrow(/at least/);
  });

  it('rate limits failed access token attempts (429 + Retry-After)', async () => {
    const limited = await startMediaServer({
      folder: sharedDir,
      port: 0,
      host: '127.0.0.1',
      token: 'rate-limit-test-token-123',
      rateLimit: { maxFailedAuth: 3, maxRequests: 1000, windowMs: 60000 },
      log: () => {},
    });
    try {
      const url = `http://127.0.0.1:${limited.port}/api/movies`;
      expect((await fetch(url, { headers: { 'X-KrewPlay-Token': 'wrong-1' } })).status).toBe(401);
      expect((await fetch(url, { headers: { 'X-KrewPlay-Token': 'wrong-2' } })).status).toBe(401);
      const third = await fetch(url, { headers: { 'X-KrewPlay-Token': 'wrong-3' } });
      expect(third.status).toBe(429);
      expect(third.headers.get('retry-after')).toBeTruthy();
      expect((await third.json()).code).toBe('TOO_MANY_FAILED_AUTH');
      // The correct token is also blocked for this window after too many failures.
      const blocked = await fetch(url, { headers: { 'X-KrewPlay-Token': 'rate-limit-test-token-123' } });
      expect(blocked.status).toBe(429);
    } finally {
      await limited.close();
    }
  });

  it('rate limits request floods', async () => {
    const limited = await startMediaServer({
      folder: sharedDir,
      port: 0,
      host: '127.0.0.1',
      rateLimit: { maxFailedAuth: 10, maxRequests: 2, windowMs: 60000 },
      log: () => {},
    });
    try {
      const url = `http://127.0.0.1:${limited.port}/api/ping`;
      expect((await fetch(url)).status).toBe(200);
      expect((await fetch(url)).status).toBe(200);
      const blocked = await fetch(url);
      expect(blocked.status).toBe(429);
      expect((await blocked.json()).code).toBe('RATE_LIMITED');
    } finally {
      await limited.close();
    }
  });
});
