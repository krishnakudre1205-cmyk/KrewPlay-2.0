import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { UserRepository, UserRecord } from '../repositories/user.repository.js';
import { cryptoUtils } from '../utils/crypto.utils.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-secret-key-change-in-prod';

export class AuthService {
  static async register(username: string, email: string | undefined, password: string) {
    const existing = await UserRepository.findByUsername(username);
    if (existing) {
      throw new Error('Username is already taken');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = 'usr_' + cryptoUtils.generateId(8);

    const user = await UserRepository.create({
      id: userId,
      username,
      email,
      passwordHash,
      avatarJson: JSON.stringify({
        emoji: '🍿',
        gradient: 'from-indigo-600 to-violet-600',
      }),
    });

    const token = this.generateToken(user);
    return { user: this.sanitizeUser(user), token };
  }

  static async login(username: string, password: string) {
    const user = await UserRepository.findByUsername(username);
    if (!user) {
      throw new Error('Invalid username or password');
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      throw new Error('Invalid username or password');
    }

    const token = this.generateToken(user);
    return { user: this.sanitizeUser(user), token };
  }

  static generateToken(user: UserRecord): string {
    return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, {
      expiresIn: '7d',
    });
  }

  static verifyToken(token: string): { id: string; username: string } {
    return jwt.verify(token, JWT_SECRET) as { id: string; username: string };
  }

  static sanitizeUser(user: UserRecord) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      avatar: user.avatar_json ? JSON.parse(user.avatar_json) : undefined,
      createdAt: user.created_at,
    };
  }
}
