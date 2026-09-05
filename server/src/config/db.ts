import { createClient, Client } from '@libsql/client';
import dotenv from 'dotenv';

dotenv.config();

const dbUrl = process.env.TURSO_DATABASE_URL || 'file:./local.db';
const authToken = process.env.TURSO_AUTH_TOKEN;

export const db: Client = createClient({
  url: dbUrl,
  authToken: authToken,
});

export async function initDb() {
  console.log('[DB] Initializing database tables & schema...');
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL.startsWith('file:'))
  ) {
    console.warn(
      '[DB WARNING] Running in production mode with local file SQLite database! Configure TURSO_DATABASE_URL (libsql://...) and TURSO_AUTH_TOKEN for cloud persistence.'
    );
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

  console.log('[DB] Schema migrations complete.');
}
