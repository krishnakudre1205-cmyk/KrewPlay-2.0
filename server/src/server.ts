import dns from 'dns';
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(process.cwd(), 'server/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { initDb } from './config/db.js';
import authRoutes from './routes/auth.routes.js';
import movieRoutes from './routes/movie.routes.js';
import { setupRoomSocket } from './sockets/room.socket.js';
import { StorageService } from './services/storage.service.js';


const app = express();
const httpServer = createServer(app);

const rawCorsOrigin = process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS;
const productionOrigins = rawCorsOrigin
  ? rawCorsOrigin.split(',').map((o) => o.trim()).filter(Boolean)
  : [];

const isProd = process.env.NODE_ENV === 'production';

// In production, restrict to CORS_ORIGIN; in development, allow local development seamlessly
const socketCorsOrigin =
  isProd && productionOrigins.length > 0
    ? productionOrigins.length === 1
      ? productionOrigins[0]
      : productionOrigins
    : '*';

const expressCorsOrigin =
  isProd && productionOrigins.length > 0 ? productionOrigins : true;

const io = new Server(httpServer, {
  cors: {
    origin: socketCorsOrigin,
    methods: ['GET', 'POST'],
  },
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    origin: expressCorsOrigin,
    credentials: true,
  })
);
app.use(compression());
app.use(express.json());

// Serve local media uploads directory (robust to cwd being root or server directory)
const configuredStorage = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');
const rootStorage = path.resolve(process.cwd(), 'storage');
const parentStorage = path.resolve(process.cwd(), '..', 'storage');

app.use('/storage', express.static(configuredStorage));
if (fs.existsSync(rootStorage) && rootStorage !== configuredStorage) {
  app.use('/storage', express.static(rootStorage));
}
if (fs.existsSync(parentStorage) && parentStorage !== configuredStorage) {
  app.use('/storage', express.static(parentStorage));
}

// Fallback to real S3 storage streaming for cloud-backed objects
app.get(/^\/storage\/(.+)$/, async (req, res, next) => {
  if (StorageService.isS3Configured()) {
    const rawKey = (req.params as any)[0];
    if (!rawKey || rawKey.includes('..')) {
      return res.status(400).json({ message: 'Invalid storage key' });
    }
    try {
      await StorageService.streamS3Object(rawKey, req, res);
      return;
    } catch (err: any) {
      if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
        return res.status(404).json({ message: 'Object not found in storage' });
      }
      return next(err);
    }
  }
  next();
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/movies', movieRoutes);

app.get(['/health', '/api/health'], (_req, res) => {
  res.json({
    status: 'ok',
    service: 'KrewPlay 2.0 Server',
    timestamp: new Date().toISOString(),
  });
});

// Centralized Safe Error Handling Middleware
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction): void => {
  if (err && (err.code === 'LIMIT_FILE_SIZE' || err.message === 'File too large')) {
    res.status(413).json({
      message: 'Movie file is too large',
      code: 'FILE_TOO_LARGE',
    });
    return;
  }

  const status = typeof err.status === 'number' ? err.status : (typeof err.statusCode === 'number' ? err.statusCode : 500);
  if (process.env.NODE_ENV === 'production') {
    res.status(status).json({
      message: status < 500 && err.message ? err.message : 'An internal server error occurred',
    });
    return;
  }

  res.status(status).json({
    message: err.message || 'Internal server error',
    error: err.stack ? err.stack : err,
  });
  return;
});

// Setup Socket.IO Event Handlers
setupRoomSocket(io);

const PORT = process.env.PORT || 5000;

export { app, httpServer };

async function startServer() {
  try {
    await initDb();
  } catch (err: any) {
    console.error('[Server DB Init Error]:', err.message || err);
  }
  httpServer.listen(PORT, () => {
    console.log(`[KrewPlay 2.0 Server] Running on http://localhost:${PORT}`);
  });
}

// Only auto-listen if run directly
if (process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('[Server Start Error]:', err);
  });
}
