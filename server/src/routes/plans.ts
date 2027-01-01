import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { signedIn } from '../auth.js';
import { found } from '../db.js';
import { idParams, name, object, text } from '../schemas.js';
import { namedResource, orderRoute } from './common.js';

export const testColumns = `id, identifier, title, setup_criteria AS "setupCriteria", instructions,
  pass_criteria AS "passCriteria", fail_criteria AS "failCriteria"`;

interface Test {
  identifier?: string;
  title: string;
  setupCriteria?: string;
  instructions?: string;
  passCriteria?: string;
  failCriteria?: string;
}

const testBody = object(
  {
    identifier: { type: 'string', maxLength: 50 },
    title: name,
    setupCriteria: text,
    instructions: text,
    passCriteria: text,
    failCriteria: text,
  },
  ['title'],
);

const values = (test: Test) => [
  test.title,
  test.setupCriteria ?? '',
  test.instructions ?? '',
  test.passCriteria ?? '',
  test.failCriteria ?? '',
];

export function planRoutes(app: FastifyInstance, db: pg.Pool) {
  namedResource(app, db, 'plans', 'test_plans');
  orderRoute(app, db, '/api/plans/:id/order', 'tests', 'plan_id');

  app.get<{ Params: { id: number } }>(
    '/api/plans/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const plan = await db.query('SELECT id, name, description FROM test_plans WHERE id = $1', [request.params.id]);
      const tests = await db.query(`SELECT ${testColumns} FROM tests WHERE plan_id = $1 ORDER BY position, id`, [
        request.params.id,
      ]);
      return { ...found(plan.rows[0]), tests: tests.rows };
    },
  );

  app.post<{ Params: { id: number }; Body: Test }>(
    '/api/plans/:id/tests',
    { preHandler: signedIn, schema: { params: idParams, body: testBody } },
    async (request) => {
      // A blank identifier gets the next free number, such as T-0007.
      let identifier = request.body.identifier?.trim();
      while (!identifier) {
        const { rows } = await db.query<{ candidate: string; taken: boolean }>(
          `SELECT candidate, EXISTS (SELECT 1 FROM tests WHERE identifier = candidate) AS taken
             FROM (SELECT 'T-' || lpad(n::text, greatest(4, length(n::text)), '0') AS candidate
                     FROM nextval('test_identifier_seq') AS n) next`,
        );
        if (!rows[0].taken) identifier = rows[0].candidate;
      }
      const { rows } = await db.query(
        `INSERT INTO tests (plan_id, identifier, title, setup_criteria, instructions, pass_criteria, fail_criteria, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7,
                 (SELECT coalesce(max(position), 0) + 1 FROM tests WHERE plan_id = $1))
         RETURNING ${testColumns}`,
        [request.params.id, identifier, ...values(request.body)],
      );
      return rows[0];
    },
  );

  app.put<{ Params: { id: number }; Body: Test }>(
    '/api/tests/:id',
    { preHandler: signedIn, schema: { params: idParams, body: testBody } },
    async (request) => {
      const { rows } = await db.query(
        `UPDATE tests SET identifier = coalesce(nullif($2, ''), identifier), title = $3, setup_criteria = $4,
                instructions = $5, pass_criteria = $6, fail_criteria = $7
          WHERE id = $1 RETURNING ${testColumns}`,
        [request.params.id, request.body.identifier?.trim() ?? '', ...values(request.body)],
      );
      return found(rows[0]);
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/api/tests/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const { rows } = await db.query('DELETE FROM tests WHERE id = $1 RETURNING id', [request.params.id]);
      return found(rows[0]);
    },
  );
}
