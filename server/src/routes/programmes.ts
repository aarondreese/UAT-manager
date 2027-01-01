import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { signedIn } from '../auth.js';
import { found } from '../db.js';
import { idParams, object } from '../schemas.js';
import { namedResource, orderRoute } from './common.js';

export function programmeRoutes(app: FastifyInstance, db: pg.Pool) {
  namedResource(app, db, 'programmes', 'programmes');
  orderRoute(app, db, '/api/programmes/:id/order', 'programme_suites', 'programme_id');

  app.get<{ Params: { id: number } }>(
    '/api/programmes/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const programme = await db.query('SELECT id, name, description FROM programmes WHERE id = $1', [
        request.params.id,
      ]);
      const items = await db.query(
        `SELECT ps.id, 'suite' AS type, s.id AS "refId", s.name
           FROM programme_suites ps JOIN suites s ON s.id = ps.suite_id
          WHERE ps.programme_id = $1 ORDER BY ps.position, ps.id`,
        [request.params.id],
      );
      return { ...found(programme.rows[0]), items: items.rows };
    },
  );

  app.post<{ Params: { id: number }; Body: { refId: number } }>(
    '/api/programmes/:id/items',
    { preHandler: signedIn, schema: { params: idParams, body: object({ refId: idParams.properties.id }, ['refId']) } },
    async (request) => {
      const { rows } = await db.query(
        `INSERT INTO programme_suites (programme_id, suite_id, position)
         VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM programme_suites WHERE programme_id = $1))
         RETURNING id`,
        [request.params.id, request.body.refId],
      );
      return rows[0];
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/api/programme-items/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const { rows } = await db.query('DELETE FROM programme_suites WHERE id = $1 RETURNING id', [request.params.id]);
      return found(rows[0]);
    },
  );
}
