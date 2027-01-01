import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { HttpError } from './db.js';

export type Role = 'admin' | 'author' | 'tester';

export interface User {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export const COOKIE = 'uat_session';
const SESSION_HOURS = 12;
const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(':');
  const expected = Buffer.from(key, 'hex');
  const actual = await derive(password, Buffer.from(salt, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

// Only a hash of the token is stored, so a copy of the database cannot be used to sign in.
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function startSession(db: pg.Pool, reply: FastifyReply, userId: number) {
  const token = randomBytes(32).toString('hex');
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
    [hashToken(token), userId, SESSION_HOURS],
  );
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function endSession(db: pg.Pool, request: FastifyRequest, reply: FastifyReply) {
  const token = request.cookies[COOKIE];
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  reply.clearCookie(COOKIE, { path: '/' });
}

export async function currentUser(db: pg.Pool, request: FastifyRequest): Promise<User | null> {
  const token = request.cookies[COOKIE];
  if (!token) return null;
  const { rows } = await db.query<User>(
    `SELECT u.id, u.username, u.display_name AS "displayName", u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}

/** Route guard. With no roles listed, any signed-in user is allowed. */
export function allow(...roles: Role[]) {
  return async (request: FastifyRequest) => {
    if (!request.user) throw new HttpError(401, 'Please sign in');
    if (roles.length && !roles.includes(request.user.role)) {
      throw new HttpError(403, 'Your role does not allow this');
    }
  };
}
