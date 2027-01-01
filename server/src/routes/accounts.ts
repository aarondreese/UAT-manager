import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { allow, endSession, hashPassword, startSession, verifyPassword, type Role } from '../auth.js';
import { found, HttpError, transaction } from '../db.js';
import { idParams, name, object } from '../schemas.js';

const username = { type: 'string', minLength: 1, maxLength: 100, pattern: '^\\S+$' };
const password = { type: 'string', minLength: 10, maxLength: 200 };
const role = { type: 'string', enum: ['admin', 'author', 'tester'] };

const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60 * 1000;

interface NewUser {
  username: string;
  displayName: string;
  password: string;
  role: Role;
}

export function accountRoutes(app: FastifyInstance, db: pg.Pool) {
  const failures = new Map<string, { count: number; until: number }>();

  app.get('/api/session', async (request) => {
    const { rows } = await db.query<{ any: boolean }>('SELECT EXISTS (SELECT 1 FROM users) AS any');
    return { user: request.user, needsSetup: !rows[0].any };
  });

  // Creates the first administrator. Refused once any user exists.
  app.post<{ Body: Omit<NewUser, 'role'> }>(
    '/api/setup',
    { schema: { body: object({ username, displayName: name, password }, ['username', 'displayName', 'password']) } },
    async (request, reply) => {
      const hash = await hashPassword(request.body.password);
      const id = await transaction(db, async (client) => {
        await client.query('LOCK TABLE users IN EXCLUSIVE MODE');
        const existing = await client.query('SELECT 1 FROM users LIMIT 1');
        if (existing.rowCount) throw new HttpError(409, 'Setup has already been done');
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO users (username, display_name, password_hash, role) VALUES ($1, $2, $3, 'admin') RETURNING id`,
          [request.body.username, request.body.displayName, hash],
        );
        return rows[0].id;
      });
      await startSession(db, reply, id);
      return { ok: true };
    },
  );

  app.post<{ Body: { username: string; password: string } }>(
    '/api/login',
    { schema: { body: object({ username, password: { type: 'string', maxLength: 200 } }, ['username', 'password']) } },
    async (request, reply) => {
      const key = request.body.username.toLowerCase();
      const record = failures.get(key);
      if (record && record.count >= MAX_FAILURES && record.until > Date.now()) {
        throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
      }
      const { rows } = await db.query<{ id: number; password_hash: string }>(
        'SELECT id, password_hash FROM users WHERE lower(username) = $1 AND active',
        [key],
      );
      if (!rows[0] || !(await verifyPassword(request.body.password, rows[0].password_hash))) {
        const count = record && record.until > Date.now() ? record.count + 1 : 1;
        if (failures.size > 1000) failures.clear();
        failures.set(key, { count, until: Date.now() + LOCK_MS });
        throw new HttpError(401, 'Wrong user name or password');
      }
      failures.delete(key);
      await startSession(db, reply, rows[0].id);
      return { ok: true };
    },
  );

  app.post('/api/logout', async (request, reply) => {
    await endSession(db, request, reply);
    return { ok: true };
  });

  const admin = allow('admin');

  app.get('/api/users', { preHandler: admin }, async () => {
    const { rows } = await db.query(
      `SELECT id, username, display_name AS "displayName", role, active FROM users ORDER BY lower(username)`,
    );
    return rows;
  });

  app.post<{ Body: NewUser }>(
    '/api/users',
    {
      preHandler: admin,
      schema: { body: object({ username, displayName: name, password, role }, ['username', 'displayName', 'password', 'role']) },
    },
    async (request) => {
      const { body } = request;
      const { rows } = await db.query(
        `INSERT INTO users (username, display_name, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id`,
        [body.username, body.displayName, await hashPassword(body.password), body.role],
      );
      return rows[0];
    },
  );

  app.patch<{ Params: { id: number }; Body: { role?: Role; active?: boolean; password?: string } }>(
    '/api/users/:id',
    { preHandler: admin, schema: { params: idParams, body: object({ role, active: { type: 'boolean' }, password }) } },
    async (request) => {
      const { id } = request.params;
      const { role: newRole, active, password: newPassword } = request.body;
      // Stops an administrator locking everyone out.
      if (id === request.user!.id && (active === false || (newRole && newRole !== 'admin'))) {
        throw new HttpError(409, 'You cannot remove your own administrator access');
      }
      const hash = newPassword ? await hashPassword(newPassword) : null;
      const { rows } = await db.query(
        `UPDATE users SET role = coalesce($2, role), active = coalesce($3, active),
                password_hash = coalesce($4, password_hash)
          WHERE id = $1 RETURNING id`,
        [id, newRole ?? null, active ?? null, hash],
      );
      found(rows[0]);
      if (hash || active === false) await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
      return { ok: true };
    },
  );
}
