// Errors in the format shared by every GrantLens service:
//   { "error": { "code": "NOT_FOUND", "message": "..." } }
// Errors that come from a backend service already have this format and are passed through
// as they are; this file only covers the errors the gateway produces itself.
import { STATUS_CODES } from 'node:http';

// An error a route or hook throws on purpose: httpError(401, 'UNAUTHORIZED', '...').
export function httpError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

function body(code, message) {
  return { error: { code, message } };
}

// 404 -> NOT_FOUND, 413 -> PAYLOAD_TOO_LARGE...
function codeOf(statusCode) {
  return (STATUS_CODES[statusCode] ?? 'ERROR').toUpperCase().replace(/[^A-Z]+/g, '_');
}

export function registerErrorHandlers(app) {
  app.setErrorHandler((err, request, reply) => {
    const status = err.statusCode ?? 500;
    // On a proxied route, a 5xx error means the proxy could not reach the service (stopped
    // container, refused connection, timeout...). A 5xx answer of the service itself is not
    // an error here: it is passed through like any other answer.
    const service = request.routeOptions.config?.service;
    if (status >= 500 && service) {
      request.log.warn({ err }, `${service} unavailable`);
      return reply.status(503).send(body('SERVICE_UNAVAILABLE', `${service} is not available, try again later`));
    }
    if (status >= 500) {
      request.log.error(err);
      return reply.status(500).send(body('INTERNAL_ERROR', 'Unexpected error'));
    }
    // Our own errors have a readable code; Fastify's own ones (FST_...) get the status name.
    const code = err.code && !err.code.startsWith('FST_') ? err.code : codeOf(status);
    return reply.status(status).send(body(code, err.message));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send(body('NOT_FOUND', `Route ${request.method} ${request.url} not found`));
  });
}
