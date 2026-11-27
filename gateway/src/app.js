import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { registerJwt } from './auth.js';
import { httpError, registerErrorHandlers } from './errors.js';
import healthRoutes from './health.js';
import { buildPublicSpec } from './openapi.js';
import proxyRoutes from './routes.js';
import { registerSpa } from './spa.js';

// Backend services the gateway talks to (URLs come from .env).
export function servicesFromEnv(env = process.env) {
  return {
    'users-service': env.USERS_SERVICE_URL,
    'search-service': env.SEARCH_SERVICE_URL,
  };
}

// Requests per minute and client IP: on every route, and on /api/auth/* (password guessing).
export const RATE_LIMIT = { max: 100, timeWindow: '1 minute' };
export const AUTH_RATE_LIMIT = { max: 10, timeWindow: '1 minute' };
// The assistant (task 3.5): each question runs the LLM for several seconds.
export const ASSISTANT_RATE_LIMIT = { max: 10, timeWindow: '1 minute' };

// Builds the app without starting it, so tests can use app.inject().
export async function buildApp({
  services = servicesFromEnv(),
  jwtSecret,
  rateLimit: limit = RATE_LIMIT,
  authRateLimit = AUTH_RATE_LIMIT,
  assistantRateLimit = ASSISTANT_RATE_LIMIT,
  clientDir = process.env.CLIENT_DIR, // folder of the built SPA; without it, only the API
  logger = false,
} = {}) {
  const app = Fastify({ logger });
  app.decorateRequest('userId', null);
  registerErrorHandlers(app, { spa: Boolean(clientDir) });

  await app.register(rateLimit, {
    ...limit,
    // Thrown, so the error handler sends it in the common format.
    errorResponseBuilder: (request, context) =>
      httpError(429, 'RATE_LIMITED', `Too many requests, try again in ${context.after}`),
  });

  await app.register(swagger, {
    hideUntagged: true, // the proxy routes: their docs come from each service
    openapi: {
      info: {
        title: 'GrantLens API',
        version: '0.1.0',
        description:
          'Public API of GrantLens. Every request goes through this gateway, which forwards it ' +
          'to users-service or search-service. Routes marked with a lock need ' +
          '`Authorization: Bearer <token>` (get one with `/api/auth/login`). Every error has the ' +
          'format `{ "error": { "code": "...", "message": "..." } }`; too many requests answer ' +
          '429 `RATE_LIMITED`. The same search and grant detail are also available as read-only ' +
          'GraphQL at `/api/graphql` (open it in the browser for GraphiQL; see docs/graphql.md).',
      },
      tags: [{ name: 'health', description: 'Status of the gateway and every service.' }],
    },
  });

  await registerJwt(app, { jwtSecret });
  await app.register(healthRoutes, { services });
  await app.register(proxyRoutes, { services, rateLimits: { auth: authRateLimit, assistant: assistantRateLimit } });

  // The spec is built from the services' specs on every request (they are small), so
  // it is always up to date. Swagger UI's transform must be synchronous, so a preHandler
  // builds it first (only for the spec itself, not for Swagger UI's own JS and CSS files).
  let publicSpec;
  const loadSpec = async (request) => {
    if (/\/(json|yaml)$/.test(request.routeOptions.url)) {
      publicSpec = await buildPublicSpec(app.swagger(), services);
    }
  };
  await app.register(swaggerUi, {
    routePrefix: '/api/docs',
    uiHooks: { preHandler: loadSpec },
    transformSpecification: () => publicSpec,
    transformSpecificationClone: false,
  });
  app.get('/api/openapi.json', { schema: { hide: true } }, async () =>
    buildPublicSpec(app.swagger(), services),
  );

  if (clientDir) await registerSpa(app, { clientDir });

  return app;
}
