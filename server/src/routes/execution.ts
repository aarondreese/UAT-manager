import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { signedIn } from '../auth.js';
import { found, HttpError, transaction } from '../db.js';
import { idParams, object } from '../schemas.js';

type Outcome = 'passed' | 'passed_with_observations' | 'failed' | 'blocked';

interface AttemptBody {
  revision: number;
  setupConfirmed: boolean;
  outcome: Outcome | null;
  notes: string;
  entities: { type: string; reference: string; state: string }[];
}

const short = { type: 'string', maxLength: 500 };
const reason = { type: 'string', minLength: 1, maxLength: 2000, pattern: '\\S' };

// Nullable enums need anyOf, or validation would turn null into an empty string.
const outcome = { anyOf: [{ type: 'null' }, { type: 'string', enum: ['passed', 'passed_with_observations', 'failed', 'blocked'] }] };

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Accepts only common image formats, judged by content rather than by file name. */
function imageType(data: Buffer): string | undefined {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') {
    return 'image/webp';
  }
  return undefined;
}

/** Locks a plan so it cannot be closed while it is being changed, and checks it is still open. */
async function openPlan(client: pg.PoolClient, planId: number | undefined) {
  const { rows } = await client.query<{ status: string }>('SELECT status FROM run_plans WHERE id = $1 FOR UPDATE', [
    planId,
  ]);
  if (found(rows[0]).status !== 'open') throw new HttpError(409, 'This plan is closed. Reopen it to make changes.');
}

/** As openPlan, starting from an attempt, which must be the current one. */
async function currentAttempt(client: pg.PoolClient, attemptId: number) {
  const find = `SELECT a.revision, a.void_reason, t.run_plan_id, t.position
                  FROM attempts a JOIN run_tests t ON t.id = a.run_test_id WHERE a.id = $1`;
  const before = await client.query<{ run_plan_id: number }>(find, [attemptId]);
  await openPlan(client, found(before.rows[0]).run_plan_id);
  // Read again now the lock is held.
  const { rows } = await client.query<{ revision: number; void_reason: string | null; run_plan_id: number; position: number }>(
    find,
    [attemptId],
  );
  if (rows[0].void_reason !== null) throw new HttpError(409, 'This test has been reset. Reload the page.');
  return rows[0];
}

export function executionRoutes(app: FastifyInstance, db: pg.Pool) {
  const byId = { preHandler: signedIn, schema: { params: idParams } };

  app.put<{ Params: { id: number }; Body: AttemptBody }>(
    '/api/attempts/:id',
    {
      preHandler: signedIn,
      schema: {
        params: idParams,
        body: object(
          {
            revision: { type: 'integer' },
            setupConfirmed: { type: 'boolean' },
            outcome,
            notes: { type: 'string', maxLength: 20000 },
            entities: {
              type: 'array',
              maxItems: 100,
              items: object({ type: short, reference: short, state: short }, ['type', 'reference', 'state']),
            },
          },
          ['revision', 'setupConfirmed', 'outcome', 'notes', 'entities'],
        ),
      },
    },
    (request) =>
      transaction(db, async (client) => {
        const { id } = request.params;
        const body = request.body;
        const attempt = await currentAttempt(client, id);
        if (attempt.revision !== body.revision) {
          throw new HttpError(409, 'Someone else saved this test. Reload the page to see their changes.');
        }
        if (body.outcome && body.outcome !== 'blocked' && !body.setupConfirmed) {
          throw new HttpError(409, 'Confirm the set-up before recording this outcome');
        }
        if (body.outcome) {
          const earlier = await client.query(
            `SELECT 1 FROM run_tests t JOIN attempts a ON a.run_test_id = t.id
              WHERE t.run_plan_id = $1 AND t.position < $2 AND a.void_reason IS NULL AND a.outcome IS NULL LIMIT 1`,
            [attempt.run_plan_id, attempt.position],
          );
          if (earlier.rowCount) throw new HttpError(409, 'Record the earlier tests in this plan first');
        }
        await client.query(
          `UPDATE attempts SET setup_confirmed = $2, outcome = $3, notes = $4, entities = $5,
                  revision = revision + 1, updated_by = $6, updated_at = now() WHERE id = $1`,
          [id, body.setupConfirmed, body.outcome, body.notes, JSON.stringify(body.entities), request.user!.id],
        );
        return { ok: true };
      }),
  );

  app.post<{ Params: { id: number }; Body: { reason: string } }>(
    '/api/attempts/:id/reset',
    { preHandler: signedIn, schema: { params: idParams, body: object({ reason }, ['reason']) } },
    (request) =>
      transaction(db, async (client) => {
        const { id } = request.params;
        await currentAttempt(client, id);
        await client.query(
          'UPDATE attempts SET void_reason = $2, updated_by = $3, updated_at = now() WHERE id = $1',
          [id, request.body.reason, request.user!.id],
        );
        // The new attempt keeps which entities are needed, with their state to be recorded again.
        const { rows } = await client.query(
          `INSERT INTO attempts (run_test_id, number, entities)
           SELECT run_test_id, number + 1,
                  coalesce((SELECT jsonb_agg(e || '{"state": ""}' ORDER BY n)
                              FROM jsonb_array_elements(entities) WITH ORDINALITY AS x(e, n)), '[]')
             FROM attempts WHERE id = $1
           RETURNING id`,
          [id],
        );
        return rows[0];
      }),
  );

  // The image arrives as base64 inside JSON, so the same cross-site protection applies as elsewhere.
  app.post<{ Params: { id: number }; Body: { filename: string; data: string } }>(
    '/api/attempts/:id/screenshots',
    {
      preHandler: signedIn,
      bodyLimit: 8 * 1024 * 1024,
      schema: {
        params: idParams,
        body: object({ filename: { type: 'string', maxLength: 200 }, data: { type: 'string' } }, ['filename', 'data']),
      },
    },
    (request) => {
      const data = Buffer.from(request.body.data, 'base64');
      const mime = imageType(data);
      if (!mime) throw new HttpError(400, 'Only PNG, JPEG, GIF and WebP images can be attached');
      if (data.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Images must be 5 MB or smaller');
      return transaction(db, async (client) => {
        await currentAttempt(client, request.params.id);
        const { rows } = await client.query(
          `INSERT INTO screenshots (attempt_id, filename, mime_type, data, uploaded_by)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [request.params.id, request.body.filename, mime, data, request.user!.id],
        );
        return rows[0];
      });
    },
  );

  app.get<{ Params: { id: number } }>('/api/screenshots/:id', byId, async (request, reply) => {
    const { rows } = await db.query<{ mime_type: string; data: Buffer }>(
      'SELECT mime_type, data FROM screenshots WHERE id = $1',
      [request.params.id],
    );
    const image = found(rows[0]);
    return reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .type(image.mime_type)
      .send(image.data);
  });

  app.delete<{ Params: { id: number } }>('/api/screenshots/:id', byId, (request) =>
    transaction(db, async (client) => {
      const shot = await client.query<{ attempt_id: number }>('SELECT attempt_id FROM screenshots WHERE id = $1', [
        request.params.id,
      ]);
      await currentAttempt(client, found(shot.rows[0]).attempt_id);
      await client.query('DELETE FROM screenshots WHERE id = $1', [request.params.id]);
      return { ok: true };
    }),
  );

  app.post<{ Params: { id: number } }>('/api/run-plans/:id/sign-off', byId, (request) =>
    transaction(db, async (client) => {
      const { id } = request.params;
      await openPlan(client, id);
      const missing = await client.query(
        `SELECT 1 FROM run_tests t JOIN attempts a ON a.run_test_id = t.id
          WHERE t.run_plan_id = $1 AND a.void_reason IS NULL AND a.outcome IS NULL LIMIT 1`,
        [id],
      );
      if (missing.rowCount) throw new HttpError(409, 'Every test needs an outcome before sign-off');
      await client.query(`UPDATE run_plans SET status = 'signed_off', closed_by = $2, closed_at = now() WHERE id = $1`, [
        id,
        request.user!.id,
      ]);
      return { ok: true };
    }),
  );

  app.post<{ Params: { id: number }; Body: { reason: string; scope: 'plan' | 'suite' | 'run' } }>(
    '/api/run-plans/:id/abandon',
    {
      preHandler: signedIn,
      schema: {
        params: idParams,
        body: object({ reason, scope: { type: 'string', enum: ['plan', 'suite', 'run'] } }, ['reason', 'scope']),
      },
    },
    (request) =>
      transaction(db, async (client) => {
        const { id } = request.params;
        await openPlan(client, id);
        // Closes the open plans in scope. Plans already signed off keep their results.
        const { rowCount } = await client.query(
          `UPDATE run_plans p SET status = 'abandoned', abandon_reason = $2, closed_by = $3, closed_at = now()
             FROM run_plans origin
            WHERE origin.id = $1 AND p.run_id = origin.run_id AND p.status = 'open'
              AND (p.id = origin.id OR $4 = 'run' OR ($4 = 'suite' AND starts_with(p.suite_key, origin.suite_key)))`,
          [id, request.body.reason, request.user!.id, request.body.scope],
        );
        return { abandoned: rowCount };
      }),
  );

  app.post<{ Params: { id: number } }>('/api/run-plans/:id/reopen', byId, async (request) => {
    const { rows } = await db.query(
      `UPDATE run_plans SET status = 'open', closed_by = NULL, closed_at = NULL, abandon_reason = NULL
        WHERE id = $1 RETURNING id`,
      [request.params.id],
    );
    return found(rows[0]);
  });
}
