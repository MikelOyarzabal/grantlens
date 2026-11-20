import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import { registerErrorHandlers } from './errors.js';
import authRoutes from './routes/auth.js';
import healthRoutes from './routes/health.js';

// Builds the app without starting it, so tests can use app.inject().
export async function buildApp({
  db,
  jwtSecret,
  jwtExpiresIn = '7d',
  bcryptRounds = 12,
  logger = false,
} = {}) {
  const app = Fastify({ logger });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'GrantLens users-service',
        version: '0.1.0',
        description:
          'Accounts, profiles, saved grants and alerts. Internal service: clients reach it ' +
          'through the gateway under `/api/...`. Every error has the format ' +
          '`{ "error": { "code": "...", "message": "..." } }`.',
      },
      tags: [
        { name: 'auth', description: 'Create an account and log in (returns a JWT).' },
        { name: 'health', description: "Service status, used by the gateway's `/api/health`." },
      ],
    },
  });

  // Signs the tokens. The gateway checks them with the same JWT_SECRET.
  await app.register(jwt, { secret: jwtSecret, sign: { expiresIn: jwtExpiresIn } });
  registerErrorHandlers(app);

  await app.register(healthRoutes, { db });
  await app.register(authRoutes, { db, bcryptRounds });

  // OpenAPI spec, read later by the gateway to build /api/docs.
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
