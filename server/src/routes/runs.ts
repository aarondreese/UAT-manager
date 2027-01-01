import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { signedIn } from '../auth.js';
import { found, HttpError, transaction } from '../db.js';
import { idParams, name, object, text } from '../schemas.js';
import type { SuiteSnapshot } from './suites.js';
import { testColumns } from './plans.js';

interface SnapshotTest {
  identifier: string;
  title: string;
  setupCriteria: string;
  instructions: string;
  passCriteria: string;
  failCriteria: string;
}

interface PlannedPlan {
  path: string;
  key: string;
  name: string;
  description: string;
  tests: SnapshotTest[];
}

/** Lists every plan in a published suite, in order, with where it sits. */
function flatten(suite: SuiteSnapshot, path: string, key: string): PlannedPlan[] {
  return suite.items.flatMap((item, index) =>
    'suite' in item
      ? flatten(item.suite, `${path} / ${item.suite.name}`, `${key}${index}/`)
      : [{ ...item.plan, tests: item.plan.tests as SnapshotTest[], path, key }],
  );
}

async function createRun(client: pg.PoolClient, programmeId: number, runName: string, userId: number) {
  const programme = await client.query('SELECT id FROM programmes WHERE id = $1', [programmeId]);
  found(programme.rows[0]);
  // Each suite in the programme is run at its latest published version.
  const suites = await client.query<{ name: string; snapshot: SuiteSnapshot | null }>(
    `SELECT s.name, v.snapshot
       FROM programme_suites ps
       JOIN suites s ON s.id = ps.suite_id
       LEFT JOIN LATERAL (SELECT snapshot FROM suite_versions WHERE suite_id = s.id ORDER BY version DESC LIMIT 1) v ON true
      WHERE ps.programme_id = $1 ORDER BY ps.position, ps.id`,
    [programmeId],
  );
  const unpublished = suites.rows.filter((s) => !s.snapshot).map((s) => s.name);
  if (unpublished.length) {
    throw new HttpError(409, `Publish a version of these suites first: ${unpublished.join(', ')}`);
  }
  const plans = suites.rows.flatMap((s, i) => flatten(s.snapshot!, s.snapshot!.name, `${i}/`));
  if (!plans.some((p) => p.tests.length)) throw new HttpError(409, 'The published suites contain no tests');

  const run = await client.query<{ id: number }>(
    'INSERT INTO runs (programme_id, name, created_by) VALUES ($1, $2, $3) RETURNING id',
    [programmeId, runName, userId],
  );
  for (const [position, plan] of plans.filter((p) => p.tests.length).entries()) {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO run_plans (run_id, position, suite_path, suite_key, name, description)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [run.rows[0].id, position, plan.path, plan.key, plan.name, plan.description],
    );
    for (const [testPosition, test] of plan.tests.entries()) {
      await client.query(
        `WITH t AS (
           INSERT INTO run_tests (run_plan_id, position, identifier, title, setup_criteria, instructions, pass_criteria, fail_criteria)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
         ) INSERT INTO attempts (run_test_id, number) SELECT id, 1 FROM t`,
        [
          inserted.rows[0].id,
          testPosition,
          test.identifier,
          test.title,
          test.setupCriteria,
          test.instructions,
          test.passCriteria,
          test.failCriteria,
        ],
      );
    }
  }
  return run.rows[0];
}

export function runRoutes(app: FastifyInstance, db: pg.Pool) {
  const byId = { preHandler: signedIn, schema: { params: idParams } };

  app.get('/api/runs', { preHandler: signedIn }, async () => {
    const { rows } = await db.query(
      `SELECT r.id, r.name, r.created_at AS "createdAt",
              count(p.id)::int AS plans, count(p.id) FILTER (WHERE p.status <> 'open')::int AS closed
         FROM runs r LEFT JOIN run_plans p ON p.run_id = r.id
        GROUP BY r.id ORDER BY r.created_at DESC, r.id DESC`,
    );
    return rows;
  });

  app.post<{ Body: { programmeId: number; name: string } }>(
    '/api/runs',
    {
      preHandler: signedIn,
      schema: { body: object({ programmeId: idParams.properties.id, name }, ['programmeId', 'name']) },
    },
    (request) =>
      transaction(db, (client) => createRun(client, request.body.programmeId, request.body.name, request.user!.id)),
  );

  app.get<{ Params: { id: number } }>('/api/runs/:id', byId, async (request) => {
    const run = await db.query('SELECT id, name FROM runs WHERE id = $1', [request.params.id]);
    const plans = await db.query(
      `SELECT p.id, p.name, p.suite_path AS "suitePath", p.status, p.abandon_reason AS "abandonReason",
              (SELECT count(*) FROM run_tests t WHERE t.run_plan_id = p.id)::int AS tests,
              (SELECT count(*) FROM run_tests t JOIN attempts a ON a.run_test_id = t.id
                WHERE t.run_plan_id = p.id AND a.void_reason IS NULL AND a.outcome IS NOT NULL)::int AS done,
              coalesce((SELECT json_agg(json_build_object('id', u.id, 'displayName', u.display_name) ORDER BY u.display_name)
                          FROM run_plan_testers pt JOIN users u ON u.id = pt.user_id
                         WHERE pt.run_plan_id = p.id), '[]') AS testers
         FROM run_plans p WHERE p.run_id = $1 ORDER BY p.position`,
      [request.params.id],
    );
    return { ...found(run.rows[0]), plans: plans.rows };
  });

  app.delete<{ Params: { id: number } }>('/api/runs/:id', byId, (request) =>
    transaction(db, async (client) => {
      // Locking the plans stops a result being recorded while the run is deleted.
      await client.query('SELECT id FROM run_plans WHERE run_id = $1 FOR UPDATE', [request.params.id]);
      const recorded = await client.query(
        `SELECT 1 FROM run_plans p JOIN run_tests t ON t.run_plan_id = p.id JOIN attempts a ON a.run_test_id = t.id
          WHERE p.run_id = $1 AND (a.revision > 0 OR a.number > 1 OR p.status <> 'open'
                OR EXISTS (SELECT 1 FROM screenshots s WHERE s.attempt_id = a.id)) LIMIT 1`,
        [request.params.id],
      );
      if (recorded.rowCount) throw new HttpError(409, 'This run has results recorded, so it cannot be deleted');
      const { rows } = await client.query('DELETE FROM runs WHERE id = $1 RETURNING id', [request.params.id]);
      return found(rows[0]);
    }),
  );

  // The people who can be assigned.
  app.get('/api/testers', { preHandler: signedIn }, async () => {
    const { rows } = await db.query(
      'SELECT id, display_name AS "displayName" FROM users WHERE active ORDER BY lower(display_name)',
    );
    return rows;
  });

  app.put<{ Params: { id: number }; Body: { userIds: number[] } }>(
    '/api/run-plans/:id/testers',
    {
      preHandler: signedIn,
      schema: {
        params: idParams,
        body: object({ userIds: { type: 'array', items: idParams.properties.id, maxItems: 200, uniqueItems: true } }, ['userIds']),
      },
    },
    (request) =>
      transaction(db, async (client) => {
        const plan = await client.query('SELECT id FROM run_plans WHERE id = $1 FOR UPDATE', [request.params.id]);
        found(plan.rows[0]);
        await client.query('DELETE FROM run_plan_testers WHERE run_plan_id = $1', [request.params.id]);
        await client.query(
          'INSERT INTO run_plan_testers (run_plan_id, user_id) SELECT $1, unnest($2::int[])',
          [request.params.id, request.body.userIds],
        );
        return { ok: true };
      }),
  );

  app.get<{ Params: { id: number } }>('/api/run-plans/:id', byId, async (request) => {
    const { id } = request.params;
    const plan = await db.query(
      `SELECT p.id, p.run_id AS "runId", r.name AS "runName", p.name, p.description, p.suite_path AS "suitePath",
              p.status, p.abandon_reason AS "abandonReason", p.closed_at AS "closedAt", u.display_name AS "closedBy"
         FROM run_plans p JOIN runs r ON r.id = p.run_id LEFT JOIN users u ON u.id = p.closed_by
        WHERE p.id = $1`,
      [id],
    );
    const tests = await db.query(
      `SELECT ${testColumns},
              (SELECT json_agg(json_build_object(
                        'id', a.id, 'number', a.number, 'setupConfirmed', a.setup_confirmed, 'outcome', a.outcome,
                        'notes', a.notes, 'entities', a.entities, 'revision', a.revision, 'voidReason', a.void_reason,
                        'updatedAt', a.updated_at, 'updatedBy', u.display_name,
                        'screenshots', coalesce((SELECT json_agg(json_build_object('id', s.id, 'filename', s.filename) ORDER BY s.id)
                                                   FROM screenshots s WHERE s.attempt_id = a.id), '[]')
                      ) ORDER BY a.number DESC)
                 FROM attempts a LEFT JOIN users u ON u.id = a.updated_by WHERE a.run_test_id = run_tests.id) AS attempts
         FROM run_tests WHERE run_plan_id = $1 ORDER BY position`,
      [id],
    );
    return { ...found(plan.rows[0]), tests: tests.rows };
  });
}
