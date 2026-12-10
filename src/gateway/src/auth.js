// JWT check (PLAN.md, architecture rule 3): users-service signs the token at login and the
// gateway checks it, with the same JWT_SECRET, on every protected route. The services
// behind it never see the token: they get the user id in the X-User-Id header.
import jwt from '@fastify/jwt';
import { httpError } from './errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerJwt(app, { jwtSecret }) {
  // Checks the signature and the expiry date ("exp") of `Authorization: Bearer <token>`.
  await app.register(jwt, { secret: jwtSecret });
}

// preHandler of the protected routes. Leaves the user id in request.userId.
export async function authenticate(request) {
  try {
    await request.jwtVerify();
  } catch (err) {
    // @fastify/jwt says why: no header, bad signature, expired...
    throw httpError(401, 'UNAUTHORIZED', err.message);
  }
  const userId = request.user?.sub;
  if (typeof userId !== 'string' || !UUID.test(userId)) {
    throw httpError(401, 'UNAUTHORIZED', 'The token does not identify a user');
  }
  request.userId = userId;
}

// Headers sent to a backend service. The client's own X-User-Id is always dropped, so
// nobody can pretend to be another user; on protected routes it is set from the token.
// `Expect: 100-continue` (sent by Windows PowerShell 5.1 on every POST with a body) is
// answered by the gateway's own HTTP server, and undici refuses to forward it: kept, it
// turned every such request into a 503.
export function headersForService(request, headers) {
  const { 'x-user-id': _clientUserId, authorization: _token, expect: _expect, ...rest } = headers;
  return request.userId ? { ...rest, 'x-user-id': request.userId } : rest;
}
