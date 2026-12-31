import pg from 'pg';
import { buildApp } from './app.js';

// Connection settings come from the standard PGHOST, PGUSER, PGPASSWORD and PGDATABASE variables.
const pool = new pg.Pool();
const app = buildApp(pool);

// An idle connection dropping must not take the process down.
pool.on('error', (error) => app.log.error(error));

await app.listen({
  host: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 3000),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
