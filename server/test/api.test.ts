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
    expect((await call('GET', '/session')).body.user.username).toBe('admin');
    expect((await call('POST', '/login', { username: 'ADMIN', password: 'wrong' }, '')).status).toBe(401);
  });

  it('lets any signed-in user do anything', async () => {
    const user = { username: 'tess', displayName: 'Tess', password: 'a long password' };
    expect((await call('POST', '/users', user)).status).toBe(200);
    const as = signIn(await call('POST', '/login', { username: 'tess', password: user.password }, ''));
    expect((await call('POST', '/plans', { name: 'By Tess' }, as)).status).toBe(200);
    expect((await call('GET', '/users', undefined, as)).status).toBe(200);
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

  it('runs a locked copy: order, set-up, reset, screenshots, sign-off and abandon', async () => {
    const plan = async (planName: string, suite: number) => {
      const id = (await call('POST', '/plans', { name: planName })).body.id;
      await call('POST', `/plans/${id}/tests`, { title: `${planName} one` });
      await call('POST', `/plans/${id}/tests`, { title: `${planName} two` });
      await call('POST', `/suites/${suite}/items`, { type: 'plan', refId: id });
      return id;
    };
    const top = (await call('POST', '/suites', { name: 'Run top' })).body.id;
    const nested = (await call('POST', '/suites', { name: 'Run nested' })).body.id;
    await plan('Alpha', top);
    await plan('Beta', nested);
    await plan('Gamma', nested);
    await call('POST', `/suites/${top}/items`, { type: 'suite', refId: nested });
    const programme = (await call('POST', '/programmes', { name: 'Run programme' })).body.id;
    await call('POST', `/programmes/${programme}/items`, { refId: top });

    const start = { programmeId: programme, name: 'Cycle 1' };
    expect((await call('POST', '/runs', start)).status).toBe(409); // nothing published yet
    await call('POST', `/suites/${top}/versions`, {});
    const run = (await call('POST', '/runs', start)).body.id;
    const plans = (await call('GET', `/runs/${run}`)).body.plans;
    expect(plans.map((p: { name: string }) => p.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(plans[1].suitePath).toBe('Run top / Run nested');

    const [alpha, beta, gamma] = plans.map((p: { id: number }) => p.id);
    const me = (await call('GET', '/session')).body.user.id;
    expect((await call('PUT', `/run-plans/${alpha}/testers`, { userIds: [me] })).status).toBe(200);

    const tests = async (id: number) => (await call('GET', `/run-plans/${id}`)).body.tests;
    const [first, second] = await tests(alpha);
    const result = { revision: 0, setupConfirmed: true, outcome: 'passed', notes: '', entities: [] };
    const save = (attempt: number, body: object) => call('PUT', `/attempts/${attempt}`, body);

    expect((await save(second.attempts[0].id, result)).status).toBe(409); // out of order
    expect((await save(first.attempts[0].id, { ...result, setupConfirmed: false })).status).toBe(409);
    const entities = [{ type: 'Customer', reference: 'C-100', state: 'Active' }];
    expect((await save(first.attempts[0].id, { ...result, outcome: null, entities })).status).toBe(200);
    expect((await save(first.attempts[0].id, result)).status).toBe(409); // stale revision

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64');
    const shots = `/attempts/${first.attempts[0].id}/screenshots`;
    expect((await call('POST', shots, { filename: 'a.png', data: Buffer.from('<svg/>').toString('base64') })).status).toBe(400);
    const shot = (await call('POST', shots, { filename: 'a.png', data: png })).body.id;
    const image = await app.inject({ url: `/api/screenshots/${shot}`, headers: { cookie } });
    expect(image.headers['content-type']).toBe('image/png');

    expect((await call('POST', `/attempts/${first.attempts[0].id}/reset`, { reason: 'Wrong customer' })).status).toBe(200);
    const [reset] = await tests(alpha);
    expect(reset.attempts.map((a: { number: number }) => a.number)).toEqual([2, 1]);
    expect(reset.attempts[0].entities).toEqual([{ type: 'Customer', reference: 'C-100', state: '' }]);
    expect(reset.attempts[1].screenshots).toHaveLength(1);
    expect((await call('DELETE', `/screenshots/${shot}`)).status).toBe(409); // kept with the voided attempt

    expect((await call('POST', `/run-plans/${alpha}/sign-off`, {})).status).toBe(409);
    expect((await save(reset.attempts[0].id, { ...result, outcome: 'passed_with_observations' })).status).toBe(200);
    expect((await save(second.attempts[0].id, { ...result, outcome: 'failed' })).status).toBe(200);
    expect((await call('POST', `/run-plans/${alpha}/sign-off`, {})).status).toBe(200);
    expect((await save(second.attempts[0].id, { ...result, revision: 1 })).status).toBe(409); // closed

    const abandoned = await call('POST', `/run-plans/${beta}/abandon`, { reason: 'Crashes', scope: 'suite' });
    expect(abandoned.body).toEqual({ abandoned: 2 });
    const after = (await call('GET', `/runs/${run}`)).body.plans;
    expect(after.map((p: { status: string }) => p.status)).toEqual(['signed_off', 'abandoned', 'abandoned']);
    expect((await call('POST', `/run-plans/${gamma}/reopen`, {})).status).toBe(200);
    expect((await call('DELETE', `/runs/${run}`)).status).toBe(409);
  });
});
