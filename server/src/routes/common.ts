import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { allow } from '../auth.js';
import { found, HttpError, transaction } from '../db.js';
import { idParams, name, object, orderBody, text } from '../schemas.js';

export const read = allow();
export const write = allow('admin', 'author');

type Table = 'test_plans' | 'suites' | 'programmes';
interface Details {
  name: string;
  description?: string;
}

/** List, create, rename and delete routes shared by plans, suites and programmes. */
export function namedResource(app: FastifyInstance, db: pg.Pool, path: string, table: Table) {
  const body = object({ name, description: text }, ['name']);

  app.get(`/api/${path}`, { preHandler: read }, async () => {
    const { rows } = await db.query(`SELECT id, name, description FROM ${table} ORDER BY lower(name), id`);
    return rows;
  });

  app.post<{ Body: Details }>(`/api/${path}`, { preHandler: write, schema: { body } }, async (request) => {
    const { rows } = await db.query(`INSERT INTO ${table} (name, description) VALUES ($1, $2) RETURNING id`, [
      request.body.name,
      request.body.description ?? '',
    ]);
    return rows[0];
  });

  app.patch<{ Params: { id: number }; Body: Details }>(
    `/api/${path}/:id`,
    { preHandler: write, schema: { params: idParams, body } },
    async (request) => {
      const { rows } = await db.query(
        `UPDATE ${table} SET name = $2, description = coalesce($3, description), updated_at = now()
          WHERE id = $1 RETURNING id`,
        [request.params.id, request.body.name, request.body.description ?? null],
      );
      return found(rows[0]);
    },
  );

  app.delete<{ Params: { id: number } }>(
    `/api/${path}/:id`,
    { preHandler: write, schema: { params: idParams } },
    async (request) => {
      const { rows } = await db.query(`DELETE FROM ${table} WHERE id = $1 RETURNING id`, [request.params.id]);
      return found(rows[0]);
    },
  );
}

/** Saves a new order for the children of one parent. `ids` must be exactly the current children. */
export function orderRoute(
  app: FastifyInstance,
  db: pg.Pool,
  url: string,
  table: 'tests' | 'suite_items' | 'programme_suites',
  parent: 'plan_id' | 'suite_id' | 'programme_id',
) {
  app.put<{ Params: { id: number }; Body: { ids: number[] } }>(
    url,
    { preHandler: write, schema: { params: idParams, body: orderBody } },
    async (request) => {
      const { ids } = request.body;
      await transaction(db, async (client) => {
        const { rows } = await client.query<{ id: number }>(
          `SELECT id FROM ${table} WHERE ${parent} = $1 FOR UPDATE`,
          [request.params.id],
        );
        const current = new Set(rows.map((row) => row.id));
        if (ids.length !== current.size || new Set(ids).size !== ids.length || !ids.every((id) => current.has(id))) {
          throw new HttpError(409, 'The list has changed. Reload and try again.');
        }
        await client.query(
          `UPDATE ${table} t SET position = o.position
             FROM unnest($1::int[]) WITH ORDINALITY AS o(id, position) WHERE t.id = o.id`,
          [ids],
        );
      });
      return { ok: true };
    },
  );
}
