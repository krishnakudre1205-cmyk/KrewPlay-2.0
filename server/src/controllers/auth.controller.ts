import { Request, Response } from 'express';
import { z } from 'zod';
import { AuthService } from '../services/auth.service.js';

const registerSchema = z.object({
  username: z.string().min(3).max(30),
  email: z.string().email().optional(),
  password: z.string().min(6),
});

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export class AuthController {
  static async register(req: Request, res: Response) {
    try {
      const parsed = registerSchema.parse(req.body);
      const result = await AuthService.register(parsed.username, parsed.email, parsed.password);
      res.status(201).json(result);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: err.errors });
        return;
      }
      res.status(400).json({ message: err.message || 'Registration failed' });
    }
  }

  static async login(req: Request, res: Response) {
    try {
      const parsed = loginSchema.parse(req.body);
      const result = await AuthService.login(parsed.username, parsed.password);
      res.json(result);
    } catch (err: any) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: 'Validation error', errors: err.errors });
        return;
      }
      res.status(401).json({ message: err.message || 'Login failed' });
    }
  }
}
