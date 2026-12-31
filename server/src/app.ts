import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';

export interface Database {
  query(sql: string): Promise<unknown>;
}

const webRoot = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function buildApp(db: Database) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { status: 'ok', database: 'ok' };
    } catch (error) {
      app.log.error(error);
      return reply.code(503).send({ status: 'error', database: 'unreachable' });
    }
  });

  // Once the web app has been built, the API also serves it.
  if (existsSync(webRoot)) {
    app.register(fastifyStatic, { root: webRoot });
  }

  return app;
}
