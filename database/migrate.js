// Applies any .sql files in ./migrations that have not run yet, in name order.
// Connection settings come from the standard PG* environment variables.
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const migrationsDir = new URL('./migrations/', import.meta.url);
const client = new pg.Client();
await client.connect();

try {
  // Stops two runs migrating the same database at once. Released when the connection closes.
  await client.query('SELECT pg_advisory_lock(727274)');
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const done = await client.query('SELECT name FROM schema_migrations');
  const seen = new Set(done.rows.map((row) => row.name));
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (seen.has(file)) continue;
    const sql = await readFile(new URL(file, migrationsDir), 'utf8');
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    await client.query('COMMIT');
    console.log(`Applied ${file}`);
  }
  console.log('Database is up to date.');
} finally {
  await client.end();
}
