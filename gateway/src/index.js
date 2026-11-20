import { buildApp } from './app.js';

const port = Number(process.env.GATEWAY_PORT ?? 8080);
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  console.error('JWT_SECRET is not set: the gateway cannot check tokens');
  process.exit(1);
}

const app = await buildApp({ jwtSecret, logger: true });

try {
  await app.listen({ host: '0.0.0.0', port });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
