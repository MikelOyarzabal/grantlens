// Protected routes (/me, /favorites, /alerts) do not see the JWT: the gateway checks it and
// forwards the user id in the X-User-Id header (PLAN.md, rule 3). users-service is not reachable
// from outside the Docker network, so it trusts that header.
import { httpError } from './errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// onRequest hook: runs before validation, so a missing header is a 401, not a 422.
export async function requireUser(request) {
  const userId = request.headers['x-user-id'];
  if (typeof userId !== 'string' || !UUID.test(userId)) {
    throw httpError(401, 'UNAUTHORIZED', 'Missing or invalid X-User-Id header (set by the gateway)');
  }
  request.userId = userId.toLowerCase();
}

// The user was deleted but their token is still valid: inserting their rows breaks the foreign key.
export const FOREIGN_KEY_VIOLATION = '23503';

export function userNotFound() {
  return httpError(404, 'USER_NOT_FOUND', 'The user of this session does not exist');
}
