import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import healthRoutes from './routes/health.js';

// Builds the app without starting it, so tests can use app.inject().
export async function buildApp({ db, logger = false } = {}) {
  const app = Fastify({ logger });

  await app.register(swagger, {
    openapi: {
      info: { title: 'GrantLens users-service', version: '0.1.0' },
    },
  });

  await app.register(healthRoutes, { db });

  // OpenAPI spec, read later by the gateway to build /api/docs.
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
