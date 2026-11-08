import { buildApp } from './app.js';
import { pool } from './db.js';

const port = Number(process.env.PORT ?? 3001);
const app = await buildApp({ db: pool, logger: true });

try {
  await app.listen({ host: '0.0.0.0', port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
