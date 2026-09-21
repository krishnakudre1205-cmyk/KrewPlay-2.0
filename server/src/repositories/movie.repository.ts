import { db } from '../config/db.js';

export type MovieProcessingStatus =
  | 'uploaded'
  | 'processing'
  | 'playable'
  | 'ready_adaptive'
  | 'ready_original_only'
  | 'processing_failed';

export type MovieProcessingStage =
  | 'uploaded'
  | 'analyzing'
  | 'preparing_first_playable'
  | 'playable'
  | 'adaptive_processing'
  | 'ready_adaptive'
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
  processing_stage?: MovieProcessingStage;
  first_playable_eta?: string;
  full_dash_eta?: string;
  encoding_speed?: string;
  renditions_json?: string;
  audio_tracks_json?: string;
  subtitle_tracks_json?: string;
  file_size?: number;
  width?: number;
  height?: number;
  codec?: string;
  user_id?: string;
  is_original_playable?: number;
  playable_url?: string;
  is_instant_play_ready?: number;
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
    isOriginalPlayable?: boolean;
    playableUrl?: string;
    isInstantPlayReady?: boolean;
  }): Promise<MovieRecord> {
    const isInstantPlayReady = movie.isInstantPlayReady !== undefined
      ? (movie.isInstantPlayReady ? 1 : 0)
      : (movie.isOriginalPlayable ? 1 : 0);
    const playableUrl = movie.playableUrl || (movie.isOriginalPlayable ? movie.videoUrl : null);

    await db.execute({
      sql: `INSERT INTO movies (id, title, description, video_url, poster_url, file_size, source_type, processing_status, processing_progress, user_id, is_original_playable, playable_url, is_instant_play_ready) 
            VALUES (?, ?, ?, ?, ?, ?, ?, 'uploaded', 0, ?, ?, ?, ?)`,
      args: [
        movie.id,
        movie.title,
        movie.description || null,
        movie.videoUrl,
        movie.posterUrl || null,
        movie.fileSize || 0,
        movie.sourceType || 'upload',
        movie.userId || null,
        movie.isOriginalPlayable ? 1 : 0,
        playableUrl,
        isInstantPlayReady,
      ],
    });
    return (await this.findById(movie.id))!;
  }

  static async updateOriginalPlayable(id: string, isPlayable: boolean): Promise<void> {
    await db.execute({
      sql: 'UPDATE movies SET is_original_playable = ? WHERE id = ?',
      args: [isPlayable ? 1 : 0, id],
    });
  }

  static async updatePlayable(id: string, playableUrl: string): Promise<void> {
    await db.execute({
      sql: `UPDATE movies SET is_instant_play_ready = 1, playable_url = ?, processing_status = CASE WHEN processing_status = 'ready_adaptive' THEN processing_status ELSE 'playable' END WHERE id = ?`,
      args: [playableUrl, id],
    });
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

  static async updateProgressDetailed(
    id: string,
    params: {
      status?: MovieProcessingStatus;
      progress?: number;
      stage?: MovieProcessingStage;
      firstPlayableEta?: string;
      fullDashEta?: string;
      encodingSpeed?: string;
      manifestUrl?: string;
      renditionsJson?: string;
      playableUrl?: string;
    }
  ): Promise<void> {
    const fields: string[] = [];
    const args: any[] = [];

    if (params.status !== undefined) {
      fields.push('processing_status = ?');
      args.push(params.status);
    }
    if (params.progress !== undefined) {
      fields.push('processing_progress = ?');
      args.push(params.progress);
    }
    if (params.stage !== undefined) {
      fields.push('processing_stage = ?');
      args.push(params.stage);
    }
    if (params.firstPlayableEta !== undefined) {
      fields.push('first_playable_eta = ?');
      args.push(params.firstPlayableEta);
    }
    if (params.fullDashEta !== undefined) {
      fields.push('full_dash_eta = ?');
      args.push(params.fullDashEta);
    }
    if (params.encodingSpeed !== undefined) {
      fields.push('encoding_speed = ?');
      args.push(params.encodingSpeed);
    }
    if (params.manifestUrl !== undefined) {
      fields.push('manifest_url = ?');
      args.push(params.manifestUrl);
    }
    if (params.renditionsJson !== undefined) {
      fields.push('renditions_json = ?');
      args.push(params.renditionsJson);
    }
    if (params.playableUrl !== undefined) {
      fields.push('playable_url = ?');
      args.push(params.playableUrl);
      fields.push('is_instant_play_ready = 1');
    }

    if (fields.length > 0) {
      args.push(id);
      await db.execute({
        sql: `UPDATE movies SET ${fields.join(', ')} WHERE id = ?`,
        args,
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
