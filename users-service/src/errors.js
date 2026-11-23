// Errors in the format shared by every GrantLens service:
//   { "error": { "code": "NOT_FOUND", "message": "..." } }
import { STATUS_CODES } from 'node:http';

// JSON Schema of an error response, used in the `response` of every route (and in OpenAPI).
export const errorResponse = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', examples: ['VALIDATION_ERROR'] },
        message: { type: 'string' },
      },
    },
  },
};

// An error a route throws on purpose: httpError(409, 'EMAIL_TAKEN', '...').
export function httpError(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

// For PATCH: Fastify drops unknown fields after checking minProperties, so { "email": "x" }
// reaches the route as {}. Called in the route to answer it like any other invalid body.
export function requireSomeField(body) {
  if (Object.keys(body).length === 0) {
    throw httpError(422, 'VALIDATION_ERROR', 'body must have at least one field that can be changed');
  }
}

function body(code, message) {
  return { error: { code, message } };
}

// 404 -> NOT_FOUND, 409 -> CONFLICT...
function codeOf(statusCode) {
  return (STATUS_CODES[statusCode] ?? 'ERROR').toUpperCase().replace(/[^A-Z]+/g, '_');
}

export function registerErrorHandlers(app) {
  app.setErrorHandler((err, request, reply) => {
    // Invalid body, query or params (route JSON Schema): 422, like search-service.
    if (err.validation) {
      return reply.status(422).send(body('VALIDATION_ERROR', err.message));
    }
    const status = err.statusCode ?? 500;
    // 503 SERVICE_UNAVAILABLE is ours on purpose ("Comprobar ahora" with search-service down):
    // it is passed on, so the client offers to try again. Any other 5xx is hidden.
    if (status === 503 && err.code === 'SERVICE_UNAVAILABLE') {
      return reply.status(503).send(body(err.code, err.message));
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
