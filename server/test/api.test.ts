import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// Needs an empty PostgreSQL database that may be wiped. Set UAT_TEST_DATABASE to its name.
const database = process.env.UAT_TEST_DATABASE;

describe.skipIf(!database)('API', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let cookie = '';

  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, as = cookie) => {
    const response = await app.inject({ method, url: `/api${url}`, payload, headers: { cookie: as } });
    return { status: response.statusCode, body: response.json(), cookies: response.cookies };
  };
  const signIn = (response: Awaited<ReturnType<typeof call>>) =>
    `${response.cookies[0].name}=${response.cookies[0].value}`;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    pool = new pg.Pool({ database });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    execFileSync('node', [fileURLToPath(new URL('../../database/migrate.js', import.meta.url))], {
      env: { ...process.env, PGDATABASE: database },
    });
    app = buildApp(pool);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('creates the first administrator once', async () => {
    expect((await call('GET', '/session')).body).toEqual({ user: null, needsSetup: true });
    expect((await call('GET', '/plans')).status).toBe(401);
    const admin = { username: 'admin', displayName: 'Admin', password: 'correct horse battery' };
    const first = await call('POST', '/setup', admin);
    expect(first.status).toBe(200);
    cookie = signIn(first);
    expect((await call('POST', '/setup', { ...admin, username: 'other' })).status).toBe(409);
    expect((await call('GET', '/session')).body.user.role).toBe('admin');
    expect((await call('POST', '/login', { username: 'ADMIN', password: 'wrong' }, '')).status).toBe(401);
  });

  it('stops testers editing', async () => {
    const tester = { username: 'tess', displayName: 'Tess', password: 'a long password', role: 'tester' };
    expect((await call('POST', '/users', tester)).status).toBe(200);
    const login = await call('POST', '/login', { username: 'tess', password: tester.password }, '');
    const as = signIn(login);
    expect((await call('GET', '/plans', undefined, as)).status).toBe(200);
    expect((await call('POST', '/plans', { name: 'No' }, as)).status).toBe(403);
    expect((await call('GET', '/users', undefined, as)).status).toBe(403);
  });

  it('refuses changes from another origin', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/plans',
      payload: { name: 'x' },
      headers: { cookie, origin: 'http://localhost:3000', host: 'localhost:3100' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('nests suites, blocks loops and publishes unchanging versions', async () => {
    const plan = (await call('POST', '/plans', { name: 'Login' })).body.id;
    const first = (await call('POST', `/plans/${plan}/tests`, { title: 'Good password' })).body;
    const second = (await call('POST', `/plans/${plan}/tests`, { title: 'Bad password', identifier: 'SEC-1' })).body;
    expect(first.identifier).toBe('T-0001');
    expect((await call('POST', `/plans/${plan}/tests`, { title: 'Copy', identifier: 'SEC-1' })).status).toBe(409);
    expect((await call('PUT', `/plans/${plan}/order`, { ids: [second.id, first.id] })).status).toBe(200);

    const inner = (await call('POST', '/suites', { name: 'Security' })).body.id;
    const outer = (await call('POST', '/suites', { name: 'Release' })).body.id;
    await call('POST', `/suites/${inner}/items`, { type: 'plan', refId: plan });
    expect((await call('POST', `/suites/${outer}/items`, { type: 'suite', refId: inner })).status).toBe(200);
    expect((await call('POST', `/suites/${inner}/items`, { type: 'suite', refId: outer })).status).toBe(409);
    expect((await call('POST', `/suites/${inner}/items`, { type: 'suite', refId: inner })).status).toBe(409);
    expect((await call('DELETE', `/plans/${plan}`)).status).toBe(409);

    expect((await call('POST', `/suites/${outer}/versions`, { note: 'First' })).body).toEqual({ version: 1 });
    await call('PUT', `/tests/${first.id}`, { title: 'Renamed' });
    const version = (await call('GET', `/suites/${outer}/versions/1`)).body;
    const tests = version.snapshot.items[0].suite.items[0].plan.tests;
    expect(tests.map((t: { title: string }) => t.title)).toEqual(['Bad password', 'Good password']);

    const programme = (await call('POST', '/programmes', { name: 'Spring' })).body.id;
    await call('POST', `/programmes/${programme}/items`, { refId: outer });
    expect((await call('GET', `/programmes/${programme}`)).body.items).toHaveLength(1);
    expect((await call('DELETE', `/suites/${outer}`)).status).toBe(409);
  });
});
