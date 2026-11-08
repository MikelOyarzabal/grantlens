import { buildApp } from './app.js';

const port = Number(process.env.GATEWAY_PORT ?? 8080);
const app = await buildApp({ logger: true });

try {
  await app.listen({ host: '0.0.0.0', port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
