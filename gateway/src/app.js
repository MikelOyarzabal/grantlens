import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import healthRoutes from './health.js';

// Backend services the gateway talks to (URLs come from .env).
export function servicesFromEnv(env = process.env) {
  return {
    'users-service': env.USERS_SERVICE_URL,
    'search-service': env.SEARCH_SERVICE_URL,
  };
}

// Builds the app without starting it, so tests can use app.inject().
export async function buildApp({ services = servicesFromEnv(), logger = false } = {}) {
  const app = Fastify({ logger });

  await app.register(swagger, {
    openapi: {
      info: { title: 'GrantLens API Gateway', version: '0.1.0' },
    },
  });

  await app.register(healthRoutes, { services });

  // Swagger UI on /api/docs comes in task 2.3; the raw spec is available already.
  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
