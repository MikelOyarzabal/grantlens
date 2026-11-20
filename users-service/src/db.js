import pg from 'pg';

// DATE columns (deadline_snapshot) as 'YYYY-MM-DD' strings. By default pg turns them into a JS
// Date at local midnight, which can shift the day when it is written back as UTC.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

// One connection pool for the whole service. Fail fast if users-db is down.
export const pool = new pg.Pool({
  connectionString: process.env.USERS_DB_URL,
  connectionTimeoutMillis: 2000,
});
