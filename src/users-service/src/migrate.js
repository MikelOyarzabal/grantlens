// Minimal SQL migration runner. Applies every migrations/*.sql file that has not
// been applied yet, in filename order (001_, 002_, ...), each in its own transaction.
// Applied files are recorded in the schema_migrations table.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

// Arbitrary number; only one process at a time may run migrations.
const LOCK_ID = 727001;

export function pendingMigrations(files, applied) {
  return files.filter((f) => f.endsWith('.sql') && !applied.has(f)).sort();
}

export async function runMigrations(pool, { dir = MIGRATIONS_DIR, log = console } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);

    const { rows } = await client.query('SELECT filename FROM schema_migrations');
    const pending = pendingMigrations(await readdir(dir), new Set(rows.map((r) => r.filename)));

    for (const file of pending) {
      const sql = await readFile(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log.info(`Applied migration ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }
    return pending;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}
