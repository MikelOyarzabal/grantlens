import pg from 'pg';

// One connection pool for the whole service. Fail fast if users-db is down.
export const pool = new pg.Pool({
  connectionString: process.env.USERS_DB_URL,
  connectionTimeoutMillis: 2000,
});
