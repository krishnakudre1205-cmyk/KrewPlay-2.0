import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import dotenv from 'dotenv';
import path from 'path';
import { initDb } from './config/db.js';
import authRoutes from './routes/auth.routes.js';
import movieRoutes from './routes/movie.routes.js';
import { setupRoomSocket } from './sockets/room.socket.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);

const rawCorsOrigin = process.env.CORS_ORIGIN;
const productionOrigins = rawCorsOrigin
  ? rawCorsOrigin.split(',').map((o) => o.trim())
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

// Serve local media uploads directory
const storageDir = path.resolve(process.env.LOCAL_STORAGE_DIR || './storage');
app.use('/storage', express.static(storageDir));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/movies', movieRoutes);

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'KrewPlay 2.0 Server',
    timestamp: new Date().toISOString(),
  });
});

// Centralized Safe Error Handling Middleware
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = typeof err.status === 'number' ? err.status : 500;
  if (process.env.NODE_ENV === 'production') {
    res.status(status).json({
      message: status < 500 && err.message ? err.message : 'An internal server error occurred',
    });
  } else {
    res.status(status).json({
      message: err.message || 'Internal server error',
      error: err.stack ? err.stack : err,
    });
  }
});

// Setup Socket.IO Event Handlers
setupRoomSocket(io);

const PORT = process.env.PORT || 5000;

export { app, httpServer };

async function startServer() {
  await initDb();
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
