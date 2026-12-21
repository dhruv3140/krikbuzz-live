import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';
import { query } from './db.js';

export type Role = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name, role: user.role },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn as jwt.SignOptions['expiresIn'] },
  );
}

function fromToken(token: string): AuthUser | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    if (!payload.sub) return null;
    return {
      id: String(payload.sub),
      email: String(payload.email ?? ''),
      name: String(payload.name ?? 'Fan'),
      role: payload.role === 'admin' ? 'admin' : 'fan',
    };
  } catch {
    return null;
  }
}

function bearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (!token || scheme.toLowerCase() !== 'bearer') return null;
  return token;
}

export function attachUser(req: Request, _res: Response, next: NextFunction): void {
  const token = bearer(req);
  if (token) {
    const user = fromToken(token);
    if (user) req.user = user;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'unauthorized', message: 'Sign in first.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'unauthorized', message: 'Sign in first.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'forbidden', message: 'Admin only.' });
    return;
  }
  next();
}

export async function findUserById(id: string): Promise<AuthUser | null> {
  const result = await query<{ id: string; email: string; name: string; role: string }>(
    'SELECT id, email, name, role FROM users WHERE id = $1',
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role === 'admin' ? 'admin' : 'fan' };
}

export async function ensureUser(input: {
  email: string;
  password: string;
  name: string;
  role: Role;
}): Promise<void> {
  const email = input.email.toLowerCase();
  const existing = await query<{ id: string; role: string }>('SELECT id, role FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    if (existing.rows[0].role !== input.role) {
      await query('UPDATE users SET role = $1 WHERE email = $2', [input.role, email]);
    }
    return;
  }
  const hash = await hashPassword(input.password);
  await query(
    'INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING',
    [email, input.name, hash, input.role],
  );
}
