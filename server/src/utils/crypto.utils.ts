import crypto from 'crypto';

export const cryptoUtils = {
  generateId(length: number = 8): string {
    return crypto.randomBytes(length).toString('hex').substring(0, length);
  },

  generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  },
};
