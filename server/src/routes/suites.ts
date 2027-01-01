import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { signedIn } from '../auth.js';
import { found, HttpError, transaction } from '../db.js';
import { idParams, object, text } from '../schemas.js';
import { namedResource, orderRoute } from './common.js';
import { testColumns } from './plans.js';

export interface SuiteSnapshot {
  id: number;
  name: string;
  description: string;
  items: ({ suite: SuiteSnapshot } | { plan: { id: number; name: string; description: string; tests: unknown[] } })[];
}

/** Copies a suite with every nested suite, plan and test as they are now. */
async function snapshot(client: pg.PoolClient, suiteId: number): Promise<SuiteSnapshot> {
  const suite = await client.query('SELECT id, name, description FROM suites WHERE id = $1', [suiteId]);
  const result: SuiteSnapshot = { ...found(suite.rows[0]), items: [] };
  const items = await client.query<{ child_suite_id: number | null; plan_id: number | null }>(
    'SELECT child_suite_id, plan_id FROM suite_items WHERE suite_id = $1 ORDER BY position, id',
    [suiteId],
  );
  for (const item of items.rows) {
    if (item.child_suite_id) {
      result.items.push({ suite: await snapshot(client, item.child_suite_id) });
    } else {
      const plan = await client.query('SELECT id, name, description FROM test_plans WHERE id = $1', [item.plan_id]);
      const tests = await client.query(`SELECT ${testColumns} FROM tests WHERE plan_id = $1 ORDER BY position, id`, [
        item.plan_id,
      ]);
      result.items.push({ plan: { ...plan.rows[0], tests: tests.rows } });
    }
  }
  return result;
}

export function suiteRoutes(app: FastifyInstance, db: pg.Pool) {
  namedResource(app, db, 'suites', 'suites');
  orderRoute(app, db, '/api/suites/:id/order', 'suite_items', 'suite_id');

  app.get<{ Params: { id: number } }>(
    '/api/suites/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const { id } = request.params;
      const suite = await db.query('SELECT id, name, description FROM suites WHERE id = $1', [id]);
      const items = await db.query(
        `SELECT i.id, CASE WHEN i.plan_id IS NULL THEN 'suite' ELSE 'plan' END AS type,
                coalesce(i.plan_id, i.child_suite_id) AS "refId", coalesce(p.name, s.name) AS name
           FROM suite_items i
           LEFT JOIN test_plans p ON p.id = i.plan_id
           LEFT JOIN suites s ON s.id = i.child_suite_id
          WHERE i.suite_id = $1 ORDER BY i.position, i.id`,
        [id],
      );
      const versions = await db.query(
        `SELECT v.version, v.note, v.published_at AS "publishedAt", u.display_name AS "publishedBy"
           FROM suite_versions v LEFT JOIN users u ON u.id = v.published_by
          WHERE v.suite_id = $1 ORDER BY v.version DESC`,
        [id],
      );
      return { ...found(suite.rows[0]), items: items.rows, versions: versions.rows };
    },
  );

  app.post<{ Params: { id: number }; Body: { type: 'plan' | 'suite'; refId: number } }>(
    '/api/suites/:id/items',
    {
      preHandler: signedIn,
      schema: {
        params: idParams,
        body: object({ type: { type: 'string', enum: ['plan', 'suite'] }, refId: idParams.properties.id }, ['type', 'refId']),
      },
    },
    async (request) => {
      const { id } = request.params;
      const { type, refId } = request.body;
      return transaction(db, async (client) => {
        // One nesting change at a time, so two edits cannot combine into a loop.
        await client.query('SELECT pg_advisory_xact_lock(727275)');
        if (type === 'suite') {
          const loop = await client.query(
            `WITH RECURSIVE inside(id) AS (
               SELECT $1::int
               UNION
               SELECT i.child_suite_id FROM suite_items i JOIN inside ON i.suite_id = inside.id
                WHERE i.child_suite_id IS NOT NULL
             ) SELECT 1 FROM inside WHERE id = $2`,
            [refId, id],
          );
          if (loop.rowCount) throw new HttpError(409, 'A suite cannot contain itself, directly or indirectly');
        }
        const column = type === 'plan' ? 'plan_id' : 'child_suite_id';
        const { rows } = await client.query(
          `INSERT INTO suite_items (suite_id, ${column}, position)
           VALUES ($1, $2, (SELECT coalesce(max(position), 0) + 1 FROM suite_items WHERE suite_id = $1))
           RETURNING id`,
          [id, refId],
        );
        return rows[0];
      });
    },
  );

  app.delete<{ Params: { id: number } }>(
    '/api/suite-items/:id',
    { preHandler: signedIn, schema: { params: idParams } },
    async (request) => {
      const { rows } = await db.query('DELETE FROM suite_items WHERE id = $1 RETURNING id', [request.params.id]);
      return found(rows[0]);
    },
  );

  app.post<{ Params: { id: number }; Body: { note?: string } }>(
    '/api/suites/:id/versions',
    { preHandler: signedIn, schema: { params: idParams, body: object({ note: text }) } },
    async (request) => {
      const { id } = request.params;
      const client = await db.connect();
      try {
        // Every read in the copy sees the database as it was at one moment.
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
        const copy = await snapshot(client, id);
        const { rows } = await client.query(
          `INSERT INTO suite_versions (suite_id, version, note, snapshot, published_by)
           VALUES ($1, (SELECT coalesce(max(version), 0) + 1 FROM suite_versions WHERE suite_id = $1), $2, $3, $4)
           RETURNING version`,
          [id, request.body.note ?? '', JSON.stringify(copy), request.user!.id],
        );
        await client.query('COMMIT');
        return rows[0];
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  );

  app.get<{ Params: { id: number; version: number } }>(
    '/api/suites/:id/versions/:version',
    {
      preHandler: signedIn,
      schema: { params: object({ id: idParams.properties.id, version: idParams.properties.id }, ['id', 'version']) },
    },
    async (request) => {
      const { rows } = await db.query(
        'SELECT version, snapshot FROM suite_versions WHERE suite_id = $1 AND version = $2',
        [request.params.id, request.params.version],
      );
      return found(rows[0]);
    },
  );
}
