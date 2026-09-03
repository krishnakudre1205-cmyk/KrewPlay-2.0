import { db } from '../config/db.js';

export interface MovieRecord {
  id: string;
  title: string;
  description?: string;
  duration?: number;
  poster_url?: string;
  video_url: string;
  processing_status?: string;
  processing_progress?: number;
  renditions_json?: string;
  audio_tracks_json?: string;
  subtitle_tracks_json?: string;
  file_size?: number;
  created_at?: string;
}

export class MovieRepository {
  static async findAll(): Promise<MovieRecord[]> {
    const rs = await db.execute('SELECT * FROM movies ORDER BY created_at DESC');
    return rs.rows as unknown as MovieRecord[];
  }

  static async findById(id: string): Promise<MovieRecord | null> {
    const rs = await db.execute({
      sql: 'SELECT * FROM movies WHERE id = ? LIMIT 1',
      args: [id],
    });
    if (rs.rows.length === 0) return null;
    return rs.rows[0] as unknown as MovieRecord;
  }

  static async create(movie: {
    id: string;
    title: string;
    description?: string;
    videoUrl: string;
    posterUrl?: string;
    fileSize?: number;
  }): Promise<MovieRecord> {
    await db.execute({
      sql: `INSERT INTO movies (id, title, description, video_url, poster_url, file_size, processing_status) 
            VALUES (?, ?, ?, ?, ?, ?, 'ready')`,
      args: [
        movie.id,
        movie.title,
        movie.description || null,
        movie.videoUrl,
        movie.posterUrl || null,
        movie.fileSize || 0,
      ],
    });
    return (await this.findById(movie.id))!;
  }

  static async updateStatus(id: string, status: string, progress: number): Promise<void> {
    await db.execute({
      sql: 'UPDATE movies SET processing_status = ?, processing_progress = ? WHERE id = ?',
      args: [status, progress, id],
    });
  }

  static async delete(id: string): Promise<void> {
    await db.execute({
      sql: 'DELETE FROM movies WHERE id = ?',
      args: [id],
    });
  }
}
