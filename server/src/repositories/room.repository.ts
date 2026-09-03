import { db } from '../config/db.js';

export interface RoomRecord {
  code: string;
  host_id: string;
  movie_id?: string;
  movie_name?: string;
  is_locked?: number;
  theme?: string;
  created_at?: string;
}

export class RoomRepository {
  static async findByCode(code: string): Promise<RoomRecord | null> {
    const rs = await db.execute({
      sql: 'SELECT * FROM rooms WHERE code = ? LIMIT 1',
      args: [code],
    });
    if (rs.rows.length === 0) return null;
    return rs.rows[0] as unknown as RoomRecord;
  }

  static async create(room: {
    code: string;
    hostId: string;
    movieId?: string;
    movieName?: string;
  }): Promise<RoomRecord> {
    await db.execute({
      sql: 'INSERT INTO rooms (code, host_id, movie_id, movie_name) VALUES (?, ?, ?, ?)',
      args: [room.code, room.hostId, room.movieId || null, room.movieName || null],
    });
    return (await this.findByCode(room.code))!;
  }

  static async updateLock(code: string, isLocked: boolean): Promise<void> {
    await db.execute({
      sql: 'UPDATE rooms SET is_locked = ? WHERE code = ?',
      args: [isLocked ? 1 : 0, code],
    });
  }

  static async delete(code: string): Promise<void> {
    await db.execute({
      sql: 'DELETE FROM rooms WHERE code = ?',
      args: [code],
    });
  }
}
