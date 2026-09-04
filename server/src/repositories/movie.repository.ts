import { db } from '../config/db.js';

export type MovieProcessingStatus =
  | 'uploaded'
  | 'processing'
  | 'ready_adaptive'
  | 'ready_original_only'
  | 'processing_failed';

export interface MovieRecord {
  id: string;
  title: string;
  description?: string;
  duration?: number;
  poster_url?: string;
  video_url: string;
  manifest_url?: string;
  source_type?: string;
  processing_status?: MovieProcessingStatus;
  processing_progress?: number;
  renditions_json?: string;
  audio_tracks_json?: string;
  subtitle_tracks_json?: string;
  file_size?: number;
  width?: number;
  height?: number;
  codec?: string;
  user_id?: string;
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
    sourceType?: string;
    userId?: string;
  }): Promise<MovieRecord> {
    await db.execute({
      sql: `INSERT INTO movies (id, title, description, video_url, poster_url, file_size, source_type, processing_status, processing_progress, user_id) 
            VALUES (?, ?, ?, ?, ?, ?, ?, 'uploaded', 0, ?)`,
      args: [
        movie.id,
        movie.title,
        movie.description || null,
        movie.videoUrl,
        movie.posterUrl || null,
        movie.fileSize || 0,
        movie.sourceType || 'upload',
        movie.userId || null,
      ],
    });
    return (await this.findById(movie.id))!;
  }

  static async updateStatus(
    id: string,
    status: MovieProcessingStatus,
    progress: number,
    manifestUrl?: string,
    renditionsJson?: string
  ): Promise<void> {
    if (manifestUrl !== undefined || renditionsJson !== undefined) {
      await db.execute({
        sql: `UPDATE movies SET processing_status = ?, processing_progress = ?, manifest_url = COALESCE(?, manifest_url), renditions_json = COALESCE(?, renditions_json) WHERE id = ?`,
        args: [status, progress, manifestUrl || null, renditionsJson || null, id],
      });
    } else {
      await db.execute({
        sql: 'UPDATE movies SET processing_status = ?, processing_progress = ? WHERE id = ?',
        args: [status, progress, id],
      });
    }
  }

  static async updateSubtitles(id: string, subtitlesJson: string): Promise<void> {
    await db.execute({
      sql: 'UPDATE movies SET subtitle_tracks_json = ? WHERE id = ?',
      args: [subtitlesJson, id],
    });
  }

  static async updateAudioTracks(id: string, audioTracksJson: string): Promise<void> {
    await db.execute({
      sql: 'UPDATE movies SET audio_tracks_json = ? WHERE id = ?',
      args: [audioTracksJson, id],
    });
  }

  static async delete(id: string): Promise<void> {
    await db.execute({
      sql: 'DELETE FROM movies WHERE id = ?',
      args: [id],
    });
  }
}
