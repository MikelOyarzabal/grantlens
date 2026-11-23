import { startAlertsScheduler } from './alerts-job.js';
import { buildApp } from './app.js';
import { pool } from './db.js';
import { runMigrations } from './migrate.js';

const port = Number(process.env.PORT ?? 3001);
const searchUrl = process.env.SEARCH_SERVICE_URL ?? 'http://search-service:8000';

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set (see .env.example)');
  process.exit(1);
}

const app = await buildApp({
  db: pool,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  logger: true,
  searchUrl,
});

try {
  await runMigrations(pool, { log: app.log });
  await app.listen({ host: '0.0.0.0', port });
  // Alerts (task 3.3): a check now and every 15 minutes; see src/alerts-job.js.
  startAlertsScheduler(pool, { searchUrl, log: app.log });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
