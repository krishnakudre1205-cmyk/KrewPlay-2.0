import { db } from '../config/db.js';

export interface UserRecord {
  id: string;
  username: string;
  email?: string;
  password_hash: string;
  avatar_json?: string;
  created_at?: string;
}

export class UserRepository {
  static async findByUsername(username: string): Promise<UserRecord | null> {
    const rs = await db.execute({
      sql: 'SELECT * FROM users WHERE username = ? LIMIT 1',
      args: [username],
    });
    if (rs.rows.length === 0) return null;
    return rs.rows[0] as unknown as UserRecord;
  }

  static async findById(id: string): Promise<UserRecord | null> {
    const rs = await db.execute({
      sql: 'SELECT * FROM users WHERE id = ? LIMIT 1',
      args: [id],
    });
    if (rs.rows.length === 0) return null;
    return rs.rows[0] as unknown as UserRecord;
  }

  static async create(user: {
    id: string;
    username: string;
    email?: string;
    passwordHash: string;
    avatarJson?: string;
  }): Promise<UserRecord> {
    await db.execute({
      sql: 'INSERT INTO users (id, username, email, password_hash, avatar_json) VALUES (?, ?, ?, ?, ?)',
      args: [user.id, user.username, user.email || null, user.passwordHash, user.avatarJson || null],
    });
    return (await this.findById(user.id))!;
  }
}
