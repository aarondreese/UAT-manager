import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /api/health', () => {
  it('reports ok when the database answers', async () => {
    const app = buildApp({ query: async () => ({}) } as unknown as pg.Pool);
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', database: 'ok' });
  });

  it('returns 503 when the database is down', async () => {
    const app = buildApp({
      query: async () => {
        throw new Error('down');
      },
    } as unknown as pg.Pool);
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(503);
  });
});
