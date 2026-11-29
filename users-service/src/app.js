import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import { registerErrorHandlers } from './errors.js';
import alertsRoutes from './routes/alerts.js';
import authRoutes from './routes/auth.js';
import favoritesRoutes from './routes/favorites.js';
import healthRoutes from './routes/health.js';
import meRoutes from './routes/me.js';

// Builds the app without starting it, so tests can use app.inject().
export async function buildApp({
  db,
  jwtSecret,
  jwtExpiresIn = '7d',
  bcryptRounds = 12,
  logger = false,
  searchUrl = 'http://search-service:8000', // "Comprobar ahora" (POST /alerts/check) and recommendations
  fetchImpl = fetch,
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
        { name: 'me', description: 'The logged-in user and their profile.' },
        { name: 'favorites', description: 'Saved grants ("Mis ayudas") and where the user is with each.' },
        { name: 'alerts', description: 'Saved searches that notify new grants.' },
        { name: 'health', description: "Service status, used by the gateway's `/api/health`." },
      ],
    },
  });

  // Signs the tokens. The gateway checks them with the same JWT_SECRET.
  await app.register(jwt, { secret: jwtSecret, sign: { expiresIn: jwtExpiresIn } });
  registerErrorHandlers(app);

  await app.register(healthRoutes, { db });
  await app.register(authRoutes, { db, bcryptRounds });
  // Protected routes: each plugin checks the X-User-Id header set by the gateway.
  await app.register(meRoutes, { db, searchUrl, fetchImpl });
  await app.register(favoritesRoutes, { db });
  await app.register(alertsRoutes, { db, searchUrl, fetchImpl });

  // OpenAPI spec, read later by the gateway to build /api/docs.
  app.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
