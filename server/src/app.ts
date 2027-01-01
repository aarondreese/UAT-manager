import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import type pg from 'pg';
import { currentUser } from './auth.js';
import { HttpError } from './db.js';
import { accountRoutes } from './routes/accounts.js';
import { executionRoutes } from './routes/execution.js';
import { planRoutes } from './routes/plans.js';
import { programmeRoutes } from './routes/programmes.js';
import { runRoutes } from './routes/runs.js';
import { suiteRoutes } from './routes/suites.js';

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));

// PostgreSQL error codes that are the caller's mistake rather than a fault.
const databaseErrors: Record<string, string> = {
  '23505': 'That already exists',
  '23503': 'It is used elsewhere, or no longer exists',
};

export function buildApp(db: pg.Pool) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  // Only JSON bodies are accepted, which plain HTML forms on other sites cannot send.
  app.removeContentTypeParser('text/plain');
  app.register(fastifyCookie);
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (request) => {
    if (!request.url.startsWith('/api/')) return;
    // Refuse changes sent by pages from another address, including other ports on this machine.
    const { origin, host } = request.headers;
    if (request.method !== 'GET' && origin && URL.parse(origin)?.host !== host) {
      throw new HttpError(403, 'Request came from another site');
    }
    if (request.url !== '/api/health') request.user = await currentUser(db, request);
  });

  app.setErrorHandler((error: FastifyError & { code?: string }, request, reply) => {
    const conflict = databaseErrors[error.code ?? ''];
    if (conflict) return reply.code(409).send({ message: conflict });
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    return reply.code(status).send({ message: status >= 500 ? 'Something went wrong on the server' : error.message });
  });

  app.get('/api/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { status: 'ok', database: 'ok' };
    } catch (error) {
      app.log.error(error);
      return reply.code(503).send({ status: 'error', database: 'unreachable' });
    }
  });

  app.register(async (routes) => {
    accountRoutes(routes, db);
    planRoutes(routes, db);
    suiteRoutes(routes, db);
    programmeRoutes(routes, db);
    runRoutes(routes, db);
    executionRoutes(routes, db);
  });

  // Once the web app has been built, the API also serves it.
  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
  }

  return app;
}
