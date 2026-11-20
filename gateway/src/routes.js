// Public routes of the gateway (PLAN.md, section 6). Each one forwards /api/<prefix>/...
// to /<prefix>/... in a backend service. Anything not listed here (the services' /health,
// /openapi.json and /internal/... routes) cannot be reached from outside. The proxy refuses
// paths with "." or ".." segments (also as %2e), so /api/grants/../internal/... does not
// reach them either.
import proxy from '@fastify/http-proxy';
import { authenticate, headersForService } from './auth.js';

export const ROUTES = [
  { prefix: '/auth', service: 'users-service', auth: false, strictRateLimit: true },
  { prefix: '/me', service: 'users-service', auth: true },
  { prefix: '/favorites', service: 'users-service', auth: true },
  { prefix: '/alerts', service: 'users-service', auth: true },
  { prefix: '/grants', service: 'search-service', auth: false },
];

// The route of the table a service path belongs to, e.g. /favorites/{id} -> /favorites.
export function routeFor(service, path) {
  return ROUTES.find(
    (r) => r.service === service && (path === r.prefix || path.startsWith(`${r.prefix}/`)),
  );
}

export default async function proxyRoutes(app, { services, authRateLimit }) {
  for (const route of ROUTES) {
    await app.register(proxy, {
      upstream: services[route.service],
      prefix: `/api${route.prefix}`,
      rewritePrefix: route.prefix,
      preHandler: route.auth ? authenticate : undefined,
      // Read by the rate limit and by the error handler (to name the service that is down).
      config: {
        service: route.service,
        ...(route.strictRateLimit ? { rateLimit: authRateLimit } : {}),
      },
      replyOptions: { rewriteRequestHeaders: headersForService },
    });
  }
}
