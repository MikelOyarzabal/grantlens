// Public routes of the gateway (PLAN.md, section 6). Each one forwards /api/<prefix>/...
// to /<prefix>/... in a backend service. Anything not listed here (the services' /health,
// /openapi.json and /internal/... routes) cannot be reached from outside. The proxy refuses
// paths with "." or ".." segments (also as %2e), so /api/grants/../internal/... does not
// reach them either.
import proxy from '@fastify/http-proxy';
import { authenticate, headersForService } from './auth.js';

export const ROUTES = [
  { prefix: '/auth', service: 'users-service', auth: false, rateLimit: 'auth' },
  { prefix: '/me', service: 'users-service', auth: true },
  { prefix: '/favorites', service: 'users-service', auth: true },
  { prefix: '/alerts', service: 'users-service', auth: true },
  { prefix: '/grants', service: 'search-service', auth: false },
  // Task 3.5: only for logged-in users, and with a lower limit (an LLM answer takes seconds).
  { prefix: '/assistant', service: 'search-service', auth: true, rateLimit: 'assistant' },
  // Task 4.7: read-only GraphQL over the same search and detail (the general rate limit).
  { prefix: '/graphql', service: 'search-service', auth: false },
];

// The route of the table a service path belongs to, e.g. /favorites/{id} -> /favorites.
export function routeFor(service, path) {
  return ROUTES.find(
    (r) => r.service === service && (path === r.prefix || path.startsWith(`${r.prefix}/`)),
  );
}

// `rateLimits`: the stricter limits some routes have, by name ({ auth, assistant }).
export default async function proxyRoutes(app, { services, rateLimits = {} }) {
  for (const route of ROUTES) {
    await app.register(proxy, {
      upstream: services[route.service],
      prefix: `/api${route.prefix}`,
      rewritePrefix: route.prefix,
      preHandler: route.auth ? authenticate : undefined,
      // Read by the rate limit and by the error handler (to name the service that is down).
      config: {
        service: route.service,
        ...(route.rateLimit ? { rateLimit: rateLimits[route.rateLimit] } : {}),
      },
      replyOptions: { rewriteRequestHeaders: headersForService, rewriteHeaders: headersForClient },
    });
  }
}

// Headers of a service's response, sent back to the client. FastAPI answers JSON as
// `application/json` without a charset, and Windows PowerShell 5.1 (Invoke-RestMethod) then
// reads it as Latin-1 and mangles every accent; JSON is always UTF-8, so say so.
export function headersForClient(headers) {
  const type = headers['content-type'];
  if (typeof type === 'string' && type.trim().toLowerCase() === 'application/json') {
    return { ...headers, 'content-type': 'application/json; charset=utf-8' };
  }
  return headers;
}
