/**
 * KrewPlay Local Network Media Server (core)
 *
 * Dependency-free Node.js HTTP server that streams video files from ONE
 * user-selected folder on the user's PC to devices on the same local network.
 *
 * Security model:
 *  - Only files inside the selected folder (and not through symlinks that
 *    leave it) are indexed. Clients never send file paths, only opaque ids.
 *  - Every API and stream request needs the random access token.
 *  - The token is never written to request logs.
 */

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const MEDIA_TYPES = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.opus': 'audio/ogg',
  '.aac': 'audio/aac',
};

const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git']);

export function isSupportedMediaFile(fileName) {
  return Boolean(MEDIA_TYPES[path.extname(fileName).toLowerCase()]);
}

export function getLanAddresses() {
  const result = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        result.push({ name, address: info.address });
      }
    }
  }
  return result;
}

export const MIN_TOKEN_LENGTH = 16;

/**
 * A token must be long enough to resist guessing. The server generates 256
 * bits of randomness by default; this check only applies to user-supplied
 * tokens (for example from --token).
 */
export function isStrongToken(token) {
  if (typeof token !== 'string') return false;
  const value = token.trim();
  if (value.length < MIN_TOKEN_LENGTH || value.length > 512) return false;
  if (/\s/.test(value)) return false;
  return true;
}

export function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export const DEFAULT_RATE_LIMIT = {
  windowMs: 60_000,
  maxRequests: 1200,
  maxFailedAuth: 10,
};

/**
 * Parse a single-range "Range: bytes=..." header.
 * Returns null (no usable range), { start, end }, or 'invalid'.
 */
export function parseRange(header, size) {
  if (!header || typeof header !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return 'invalid';
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'invalid';
  let start;
  let end;
  if (rawStart === '') {
    // Suffix range: last N bytes
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return 'invalid';
    if (start > end) return 'invalid';
    if (end >= size) end = size - 1;
  }
  if (size === 0 || start >= size || start < 0) return 'invalid';
  return { start, end };
}

function isInside(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolve a relative path inside the shared root. Returns the real absolute
 * path, or null when the path is invalid, is a symlink escape, or is not a
 * regular file.
 */
export async function resolveSafeFile(root, relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return null;
  if (relativePath.includes('\0')) return null;
  const realRoot = await fsp.realpath(root);
  const candidate = path.resolve(realRoot, relativePath);
  if (!isInside(realRoot, candidate)) return null;
  try {
    const real = await fsp.realpath(candidate);
    if (!isInside(realRoot, real)) return null;
    const stat = await fsp.stat(real);
    if (!stat.isFile()) return null;
    return { realPath: real, stat };
  } catch {
    return null;
  }
}

function movieIdFor(relativePath) {
  return crypto.createHash('sha1').update(relativePath).digest('hex').slice(0, 16);
}

/**
 * Scan the shared folder and return supported media files.
 * Hidden folders and common system folders are skipped. Symlinks that point
 * outside the shared folder are ignored.
 */
export async function scanMediaFolder(root, options = {}) {
  const maxDepth = options.maxDepth ?? 4;
  const maxFiles = options.maxFiles ?? 5000;
  const realRoot = await fsp.realpath(root);
  const movies = [];
  const idToFile = new Map();

  async function walk(dir, depth) {
    if (depth > maxDepth || movies.length >= maxFiles) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (movies.length >= maxFiles) return;
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name.toLowerCase())) continue;
      const fullPath = path.join(dir, entry.name);
      let real;
      let stat;
      try {
        real = await fsp.realpath(fullPath);
        if (!isInside(realRoot, real)) continue;
        stat = await fsp.stat(real);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (stat.isFile() && isSupportedMediaFile(entry.name)) {
        const relativePath = path.relative(realRoot, real);
        const id = movieIdFor(relativePath);
        const format = path.extname(entry.name).slice(1).toLowerCase();
        const movie = {
          id,
          title: entry.name.replace(/\.[^.]+$/, ''),
          fileName: entry.name,
          relativePath,
          size: stat.size,
          format,
          mimeType: MEDIA_TYPES[path.extname(entry.name).toLowerCase()] || 'application/octet-stream',
          modifiedAt: stat.mtime.toISOString(),
        };
        movies.push(movie);
        idToFile.set(id, { realPath: real, movie });
      }
    }
  }

  await walk(realRoot, 0);
  movies.sort((a, b) => a.title.localeCompare(b.title));
  return { movies, idToFile };
}

export function publicMovie(movie) {
  const { relativePath: _relativePath, ...safe } = movie;
  return safe;
}

function tokensEqual(expected, received) {
  if (typeof received !== 'string' || !received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createCorsHeaders(origin, allowedOrigins) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-KrewPlay-Token',
    'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
    'Access-Control-Max-Age': '600',
  };
  const allowAll = allowedOrigins.includes('*');
  if (allowAll) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

/**
 * Create and start the local media server.
 * Resolves with { server, port, token, folder, urls, close }.
 */
export async function startMediaServer(options) {
  const {
    folder,
    port = 6789,
    host = '0.0.0.0',
    token = generateToken(),
    allowedOrigins = ['*'],
    tls = null,
    log = (...args) => console.log(...args),
    scanIntervalMs = 0,
    rateLimit = null,
  } = options || {};

  if (!folder) throw new Error('A folder to share is required.');
  const realRoot = await fsp.realpath(folder);
  const rootStat = await fsp.stat(realRoot);
  if (!rootStat.isDirectory()) throw new Error('The shared path is not a folder.');

  if (token !== undefined && token !== null && token !== '' && !isStrongToken(token)) {
    throw new Error(`Access token must be at least ${MIN_TOKEN_LENGTH} characters with no spaces.`);
  }
  const activeToken = token || generateToken();

  const limits = { ...DEFAULT_RATE_LIMIT, ...(rateLimit || {}) };
  const buckets = new Map();
  const getBucket = (ip, now) => {
    let bucket = buckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      if (buckets.size > 4000) {
        for (const [key, value] of buckets) {
          if (now > value.resetAt) buckets.delete(key);
        }
      }
      bucket = { requests: 0, failedAuth: 0, resetAt: now + limits.windowMs };
      buckets.set(ip, bucket);
    }
    return bucket;
  };

  let index = await scanMediaFolder(realRoot);
  const refreshIndex = async () => {
    index = await scanMediaFolder(realRoot);
    return index;
  };

  let scanTimer = null;
  if (scanIntervalMs > 0) {
    scanTimer = setInterval(() => {
      refreshIndex().catch(() => {});
    }, scanIntervalMs);
    scanTimer.unref?.();
  }

  const allowed = Array.isArray(allowedOrigins) ? allowedOrigins : ['*'];

  const sendJson = (req, res, status, body, extraHeaders = {}) => {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...createCorsHeaders(req.headers.origin, allowed),
      ...extraHeaders,
    });
    res.end(payload);
  };

  const readToken = (req, url) => {
    const header = req.headers.authorization;
    if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
      return header.slice(7).trim();
    }
    const explicit = req.headers['x-krewplay-token'];
    if (typeof explicit === 'string' && explicit) return explicit;
    return url.searchParams.get('token') || '';
  };

  const handler = async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    // Never log the query string: it can contain the access token.
    const safePathForLog = req.url ? req.url.split('?')[0] : '/';
    try {
      let url;
      try {
        url = new URL(req.url || '/', 'http://localhost');
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Bad request');
        return;
      }
      const pathname = url.pathname;

      // Simple per-IP rate limiting. Stops password guessing and request floods.
      const clientIp = (req.socket && req.socket.remoteAddress) || 'unknown';
      const now = Date.now();
      const bucket = getBucket(clientIp, now);
      if (bucket.requests >= limits.maxRequests) {
        const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        sendJson(
          req,
          res,
          429,
          { error: 'Too many requests. Try again later.', code: 'RATE_LIMITED' },
          { 'Retry-After': String(retryAfter) }
        );
        log(`[media-server] ${method} ${safePathForLog} 429`);
        return;
      }
      if (bucket.failedAuth >= limits.maxFailedAuth) {
        const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        sendJson(
          req,
          res,
          429,
          { error: 'Too many failed access token attempts. Try again later.', code: 'TOO_MANY_FAILED_AUTH' },
          { 'Retry-After': String(retryAfter) }
        );
        log(`[media-server] ${method} ${safePathForLog} 429`);
        return;
      }
      bucket.requests += 1;

      // CORS preflight (also answers Chrome Private Network Access preflight)
      if (method === 'OPTIONS') {
        const headers = {
          ...createCorsHeaders(req.headers.origin, allowed),
          'Content-Length': '0',
        };
        if (req.headers['access-control-request-private-network'] === 'true') {
          headers['Access-Control-Allow-Private-Network'] = 'true';
        }
        res.writeHead(204, headers);
        res.end();
        return;
      }

      // Public reachability check. No folder or file information is returned.
      if (pathname === '/api/ping' && (method === 'GET' || method === 'HEAD')) {
        sendJson(req, res, 200, {
          service: 'krewplay-local-media',
          version: 1,
          status: 'ok',
          serverName: os.hostname(),
        });
        log(`[media-server] ${method} /api/ping 200`);
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        sendJson(req, res, 405, { error: 'Method not allowed' });
        log(`[media-server] ${method} ${safePathForLog} 405`);
        return;
      }

      // Everything else needs the access token.
      if (!tokensEqual(activeToken, readToken(req, url))) {
        bucket.failedAuth += 1;
        if (bucket.failedAuth >= limits.maxFailedAuth) {
          const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
          sendJson(
            req,
            res,
            429,
            { error: 'Too many failed access token attempts. Try again later.', code: 'TOO_MANY_FAILED_AUTH' },
            { 'Retry-After': String(retryAfter) }
          );
          log(`[media-server] ${method} ${safePathForLog} 429`);
          return;
        }
        sendJson(req, res, 401, {
          error: 'Access token is missing or not valid.',
          code: 'INVALID_TOKEN',
        });
        log(`[media-server] ${method} ${safePathForLog} 401`);
        return;
      }
      bucket.failedAuth = 0;

      if (pathname === '/api/movies' || pathname === '/api/status') {
        const current = await refreshIndex();
        const movies = current.movies.map(publicMovie);
        sendJson(req, res, 200, {
          status: 'ok',
          serverName: os.hostname(),
          folderName: path.basename(realRoot),
          count: movies.length,
          movies,
        });
        log(`[media-server] ${method} ${safePathForLog} 200`);
        return;
      }

      const movieMatch = /^\/api\/movies\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (movieMatch) {
        const entry = index.idToFile.get(movieMatch[1]);
        if (!entry) {
          sendJson(req, res, 404, { error: 'Movie not found.', code: 'NOT_FOUND' });
          log(`[media-server] ${method} ${safePathForLog} 404`);
          return;
        }
        sendJson(req, res, 200, publicMovie(entry.movie));
        log(`[media-server] ${method} ${safePathForLog} 200`);
        return;
      }

      const streamMatch = /^\/stream\/([A-Za-z0-9_-]+)$/.exec(pathname);
      if (streamMatch) {
        if (method === 'HEAD') {
          // Map HEAD through the same path but end with no body.
        }
        const entry = index.idToFile.get(streamMatch[1]);
        if (!entry) {
          sendJson(req, res, 404, { error: 'Movie not found.', code: 'NOT_FOUND' });
          log(`[media-server] ${method} ${safePathForLog} 404`);
          return;
        }
        let stat;
        let realPath;
        try {
          realPath = await fsp.realpath(entry.realPath);
          if (!isInside(realRoot, realPath)) throw new Error('outside-root');
          stat = await fsp.stat(realPath);
          if (!stat.isFile()) throw new Error('not-a-file');
        } catch {
          sendJson(req, res, 404, { error: 'Movie not found.', code: 'NOT_FOUND' });
          log(`[media-server] ${method} ${safePathForLog} 404`);
          return;
        }
        const size = stat.size;
        const rangeHeader = req.headers.range;
        const range = parseRange(rangeHeader, size);

        const baseHeaders = {
          'Content-Type': entry.movie.mimeType,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
          'Content-Disposition': `inline; filename="${entry.movie.fileName.replace(/["\\\r\n]/g, '_')}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Timing-Allow-Origin': allowed.includes('*') ? '*' : (req.headers.origin || ''),
          ...createCorsHeaders(req.headers.origin, allowed),
        };

        if (range === 'invalid') {
          res.writeHead(416, {
            ...baseHeaders,
            'Content-Range': `bytes */${size}`,
            'Content-Length': '0',
          });
          res.end();
          log(`[media-server] ${method} ${safePathForLog} 416`);
          return;
        }

        if (range) {
          const { start, end } = range;
          const chunkLength = end - start + 1;
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(chunkLength),
          });
          log(`[media-server] ${method} ${safePathForLog} 206 (${start}-${end}/${size})`);
          if (method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(realPath, { start, end });
          stream.on('error', () => res.destroy());
          res.on('close', () => stream.destroy());
          stream.pipe(res);
          return;
        }

        res.writeHead(200, {
          ...baseHeaders,
          'Content-Length': String(size),
        });
        log(`[media-server] ${method} ${safePathForLog} 200 (${size} bytes)`);
        if (method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(realPath);
        stream.on('error', () => res.destroy());
        res.on('close', () => stream.destroy());
        stream.pipe(res);
        return;
      }

      sendJson(req, res, 404, { error: 'Not found', code: 'NOT_FOUND' });
      log(`[media-server] ${method} ${safePathForLog} 404`);
    } catch (err) {
      log(`[media-server] Error: ${err && err.message ? err.message : 'unknown'}`);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
      }
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  };

  // Optional TLS: used only when the user provides a certificate and key.
  let server;
  if (tls && tls.cert && tls.key) {
    server = https.createServer(
      { cert: fs.readFileSync(tls.cert), key: fs.readFileSync(tls.key) },
      (req, res) => {
        handler(req, res);
      }
    );
  } else {
    server = http.createServer((req, res) => {
      handler(req, res);
    });
  }
  // Disable Node's default request timeout for long movie streams.
  server.requestTimeout = 0;
  server.headersTimeout = 60_000;
  server.keepAliveTimeout = 65_000;

  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const lan = getLanAddresses();
  const scheme = tls && tls.cert && tls.key ? 'https' : 'http';
  const urls = {
    local: `${scheme}://127.0.0.1:${actualPort}`,
    lan: lan.map((entry) => `${scheme}://${entry.address}:${actualPort}`),
  };

  const close = async () => {
    if (scanTimer) clearInterval(scanTimer);
    await new Promise((resolve) => server.close(() => resolve()));
  };

  return { server, port: actualPort, host, token: activeToken, folder: realRoot, urls, lan, close };
}
