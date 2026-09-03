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

const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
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

// Setup Socket.IO Event Handlers
setupRoomSocket(io);

const PORT = process.env.PORT || 5000;

async function startServer() {
  await initDb();
  httpServer.listen(PORT, () => {
    console.log(`[KrewPlay 2.0 Server] Running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Server Start Error]:', err);
});
