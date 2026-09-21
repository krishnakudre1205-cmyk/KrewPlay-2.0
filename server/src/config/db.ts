import dns from 'dns';
// Prioritize IPv4 DNS resolution to prevent Node/Undici from stalling on unreachable IPv6/NAT64 routes
if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

import { createClient, Client } from '@libsql/client';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure .env is loaded regardless of current working directory
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), 'server/.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const dbUrl = process.env.TURSO_DATABASE_URL || 'file:./local.db';
const authToken = process.env.TURSO_AUTH_TOKEN;
const isCloudDb = Boolean(process.env.TURSO_DATABASE_URL && !process.env.TURSO_DATABASE_URL.startsWith('file:'));

const rawClient = createClient({
  url: dbUrl,
  authToken: authToken,
});

// Resilient wrapper with exponential backoff for transient cloud network interruptions
const originalExecute = rawClient.execute.bind(rawClient);
rawClient.execute = async (stmt: any) => {
  let attempts = 0;
  const maxAttempts = 3;
  while (attempts < maxAttempts) {
    try {
      return await originalExecute(stmt);
    } catch (err: any) {
      attempts++;
      const isTransient =
        err?.message?.includes('fetch failed') ||
        err?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT' ||
        err?.cause?.name === 'ConnectTimeoutError' ||
        err?.code === 'ECONNRESET' ||
        err?.code === 'ETIMEDOUT';
      if (isTransient && attempts < maxAttempts) {
        await new Promise((r) => setTimeout(r, attempts * 250));
        continue;
      }
      throw err;
    }
  }
  return await originalExecute(stmt);
};

export const db: Client = rawClient;

export async function initDb() {
  console.log('[DB] Initializing database tables & schema...');

  if (isCloudDb) {
    try {
      await db.execute('SELECT 1 as alive;');
      console.log('[DB] Connected to Turso Cloud');
    } catch (err: any) {
      console.error('[DB Cloud Error] Failed to connect to Turso Cloud:', err.message || err);
      throw err;
    }
  } else {
    console.log('[DB] Connected to local SQLite database (LOCAL FALLBACK)');
    if (
      process.env.NODE_ENV === 'production' &&
      (!process.env.TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL.startsWith('file:'))
    ) {
      console.warn(
        '[DB WARNING] Running in production mode with local file SQLite database! Configure TURSO_DATABASE_URL (libsql://...) and TURSO_AUTH_TOKEN for cloud persistence.'
      );
    }
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE,
      password_hash TEXT NOT NULL,
      avatar_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS movies (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      duration REAL DEFAULT 0,
      poster_url TEXT,
      video_url TEXT NOT NULL,
      processing_status TEXT DEFAULT 'uploaded',
      processing_progress INTEGER DEFAULT 0,
      renditions_json TEXT,
      audio_tracks_json TEXT,
      subtitle_tracks_json TEXT,
      file_size INTEGER DEFAULT 0,
      source_type TEXT DEFAULT 'upload',
      manifest_url TEXT,
      user_id TEXT,
      is_original_playable INTEGER DEFAULT 0,
      playable_url TEXT,
      is_instant_play_ready INTEGER DEFAULT 0,
      processing_stage TEXT DEFAULT 'uploaded',
      first_playable_eta TEXT,
      full_dash_eta TEXT,
      encoding_speed TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Safe migrations for existing databases
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN user_id TEXT;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute("ALTER TABLE movies ADD COLUMN source_type TEXT DEFAULT 'upload';");
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN manifest_url TEXT;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN is_original_playable INTEGER DEFAULT 0;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN playable_url TEXT;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN is_instant_play_ready INTEGER DEFAULT 0;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute("ALTER TABLE movies ADD COLUMN processing_stage TEXT DEFAULT 'uploaded';");
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN first_playable_eta TEXT;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN full_dash_eta TEXT;');
  } catch {
    // Column already exists, ignore
  }
  try {
    await db.execute('ALTER TABLE movies ADD COLUMN encoding_speed TEXT;');
  } catch {
    // Column already exists, ignore
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY,
      host_id TEXT NOT NULL,
      movie_id TEXT,
      movie_name TEXT,
      is_locked INTEGER DEFAULT 0,
      theme TEXT DEFAULT 'default',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS watch_progress (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      movie_id TEXT NOT NULL,
      movie_title TEXT,
      room_code TEXT,
      current_position REAL DEFAULT 0,
      duration REAL DEFAULT 0,
      completed INTEGER DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, movie_id)
    );
  `);

  console.log('[DB] Schema initialized successfully');
}

