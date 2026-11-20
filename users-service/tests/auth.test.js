import { beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcrypt';
import { buildApp } from '../src/app.js';
import { FIND_USER_SQL, REGISTER_SQL } from '../src/routes/auth.js';

const SECRET = 'test-secret';

// In-memory stand-in for users-db: answers the two queries of the auth routes.
class FakeDb {
  users = [];

  async query(sql, params) {
    if (sql === REGISTER_SQL) {
      const [email, password_hash, name] = params;
      if (this.users.some((u) => u.email === email)) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      const user = {
        id: `00000000-0000-4000-8000-00000000000${this.users.length + 1}`,
        email,
        name,
        password_hash,
        created_at: new Date('2026-11-20T10:00:00Z'),
      };
      this.users.push(user);
      const { password_hash: _, ...row } = user;
      return { rows: [row] };
    }
    if (sql === FIND_USER_SQL) {
      return { rows: this.users.filter((u) => u.email === params[0]) };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }
}

const ANE = { email: 'Ane@Example.com', password: 'secreto-largo', name: ' Ane ' };

let db;
let app;

beforeEach(async () => {
  db = new FakeDb();
  app = await buildApp({ db, jwtSecret: SECRET, bcryptRounds: 4 }); // 4 rounds: fast tests
});

function post(url, payload) {
  return app.inject({ method: 'POST', url, payload });
}

describe('POST /auth/register', () => {
  it('creates the user and returns a JWT whose sub is the user id', async () => {
    const res = await post('/auth/register', ANE);

    expect(res.statusCode).toBe(201);
    const { token, user } = res.json();
    expect(user).toEqual({
      id: db.users[0].id,
      email: 'ane@example.com', // lower case
      name: 'Ane', // trimmed
      created_at: '2026-11-20T10:00:00.000Z',
    });
    const claims = app.jwt.verify(token);
    expect(claims.sub).toBe(user.id);
    expect(claims.exp - claims.iat).toBe(7 * 24 * 3600); // JWT_EXPIRES_IN default: 7d
  });

  it('stores a bcrypt hash, never the password, and never returns it', async () => {
    const res = await post('/auth/register', ANE);

    const stored = db.users[0].password_hash;
    expect(stored).not.toContain(ANE.password);
    expect(await bcrypt.compare(ANE.password, stored)).toBe(true);
    expect(res.body).not.toContain('password');
  });

  it('rejects an email that already has an account, in any case', async () => {
    await post('/auth/register', ANE);
    const res = await post('/auth/register', { ...ANE, email: 'ANE@example.com' });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: 'EMAIL_TAKEN', message: 'There is already an account with that email' },
    });
  });

  it.each([
    ['a bad email', { ...ANE, email: 'not-an-email' }],
    ['a short password', { ...ANE, password: 'corta' }],
    ['a password over 72 characters', { ...ANE, password: 'x'.repeat(73) }],
    ['a blank name', { ...ANE, name: '   ' }],
    ['no name', { email: ANE.email, password: ANE.password }],
  ])('rejects %s with 422 in the common error format', async (_, body) => {
    const res = await post('/auth/register', body);

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(db.users).toHaveLength(0);
  });
});

describe('POST /auth/login', () => {
  beforeEach(async () => {
    await post('/auth/register', ANE);
  });

  it('returns a JWT for the right password', async () => {
    const res = await post('/auth/login', { email: 'ane@example.com', password: ANE.password });

    expect(res.statusCode).toBe(200);
    expect(app.jwt.verify(res.json().token).sub).toBe(db.users[0].id);
    expect(res.json().user.email).toBe('ane@example.com');
  });

  it('gives the same 401 for a wrong password and for an unknown email', async () => {
    const wrong = await post('/auth/login', { email: 'ane@example.com', password: 'otra-clave' });
    const unknown = await post('/auth/login', { email: 'nadie@example.com', password: 'otra-clave' });

    for (const res of [wrong, unknown]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({
        error: { code: 'INVALID_CREDENTIALS', message: 'Wrong email or password' },
      });
    }
  });

  it('accepts the email in any case', async () => {
    const res = await post('/auth/login', { email: 'ANE@EXAMPLE.COM', password: ANE.password });
    expect(res.statusCode).toBe(200);
  });

  it('rejects a token signed with another secret', async () => {
    const other = await buildApp({ db, jwtSecret: 'another-secret', bcryptRounds: 4 });
    const { token } = (await post('/auth/login', { email: ANE.email, password: ANE.password })).json();

    expect(() => other.jwt.verify(token)).toThrow();
  });
});

describe('errors and OpenAPI', () => {
  it('answers 500 INTERNAL_ERROR when the database fails, without details', async () => {
    const broken = await buildApp({
      db: { query: async () => { throw new Error('connection refused'); } },
      jwtSecret: SECRET,
      bcryptRounds: 4,
    });
    const res = await broken.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'ane@example.com', password: 'x' },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } });
  });

  it('answers unknown routes with 404 NOT_FOUND', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('documents both routes and their errors in the OpenAPI spec', async () => {
    const { paths } = (await app.inject({ method: 'GET', url: '/openapi.json' })).json();

    expect(Object.keys(paths['/auth/register'].post.responses)).toEqual(['201', '409', '422']);
    expect(Object.keys(paths['/auth/login'].post.responses)).toEqual(['200', '401', '422']);
  });
});
