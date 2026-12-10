import http from 'node:http';
import Fastify from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

const SECRET = 'test-secret';
const ANE = '11111111-1111-4111-8111-111111111111';

// Two fake backend services on random ports. Each one answers every request with what it
// received, so the tests can see what the gateway forwarded.
let users;
let search;
const calls = [];

async function fakeService(name, spec) {
  const app = Fastify();
  app.get('/openapi.json', async () => spec);
  app.get('/auth/conflict', async (_, reply) =>
    reply.status(409).send({ error: { code: 'EMAIL_TAKEN', message: 'taken' } }),
  );
  // Like FastAPI: JSON without a charset in its Content-Type.
  // (written raw: Fastify itself would add the charset).
  app.get('/grants/no-charset', (_, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'content-type': 'application/json' });
    reply.raw.end(JSON.stringify({ title: 'Creación' }));
  });
  app.all('/*', async (request) => {
    const call = { service: name, method: request.method, url: request.url, headers: request.headers, body: request.body };
    calls.push(call);
    return { received: call };
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  return app;
}

const usersSpec = {
  openapi: '3.0.3',
  tags: [{ name: 'me' }, { name: 'health' }],
  paths: {
    '/health': { get: { tags: ['health'] } },
    '/auth/login': { post: { tags: ['auth'] } },
    '/me': {
      get: {
        tags: ['me'],
        parameters: [{ in: 'header', name: 'x-user-id', required: true, schema: { type: 'string' } }],
      },
    },
    '/favorites/{id}': {
      delete: {
        parameters: [
          { in: 'path', name: 'id', required: true, schema: { type: 'string' } },
          { in: 'header', name: 'x-user-id', required: true, schema: { type: 'string' } },
        ],
      },
    },
  },
};

const searchSpec = {
  openapi: '3.1.0',
  tags: [{ name: 'grants' }],
  paths: {
    '/grants/search': { get: { tags: ['grants'] } },
    '/internal/match': { post: {} },
  },
  components: { schemas: { ErrorResponse: { type: 'object' } } },
};

function urlOf(service) {
  const { port } = service.server.address();
  return `http://127.0.0.1:${port}`;
}

beforeAll(async () => {
  users = await fakeService('users-service', usersSpec);
  search = await fakeService('search-service', searchSpec);
});

afterAll(async () => {
  await users.close();
  await search.close();
});

afterEach(() => {
  calls.length = 0;
});

function services() {
  return { 'users-service': urlOf(users), 'search-service': urlOf(search) };
}

async function gateway(options = {}) {
  return buildApp({ services: services(), jwtSecret: SECRET, ...options });
}

function bearer(app, payload = { sub: ANE }) {
  return { authorization: `Bearer ${app.jwt.sign(payload)}` };
}

describe('public routes', () => {
  it('forwards /api/grants/... to search-service with the query string', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/api/grants/search?q=becas%20Erasmus&limit=5' });

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toMatchObject({ service: 'search-service', url: '/grants/search?q=becas%20Erasmus&limit=5' });
  });

  it('forwards /api/auth/... to users-service with the body', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'a@b.es', password: 'x' } });

    expect(res.json().received).toMatchObject({
      service: 'users-service', method: 'POST', url: '/auth/login', body: { email: 'a@b.es', password: 'x' },
    }); // prettier-ignore
  });

  it("drops the client's own X-User-Id header", async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/api/grants/search?q=x', headers: { 'x-user-id': ANE } });
    expect(res.json().received.headers['x-user-id']).toBeUndefined();
  });

  it('forwards a POST with Expect: 100-continue (Windows PowerShell 5.1) instead of a 503', async () => {
    const app = await gateway();
    const res = await app.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: 'a@b.es', password: 'x' }, headers: { expect: '100-continue' },
    }); // prettier-ignore

    expect(res.statusCode).toBe(200);
    expect(res.json().received).toMatchObject({ url: '/auth/login', body: { email: 'a@b.es', password: 'x' } });
    expect(res.json().received.headers.expect).toBeUndefined();
  });

  it('adds charset=utf-8 to JSON that a service sends without it', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/api/grants/no-charset' });

    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.json()).toEqual({ title: 'Creación' });
  });

  it("passes the service's errors through unchanged", async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/api/auth/conflict' });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: { code: 'EMAIL_TAKEN', message: 'taken' } });
  });
});

describe('protected routes', () => {
  it.each(['/api/me', '/api/favorites', '/api/alerts/123'])('refuses %s without a token', async (url) => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
    expect(calls).toEqual([]); // never reached the service
  });

  it('sends the user id of the token in X-User-Id, and not the token', async () => {
    const app = await gateway();
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/favorites/abc',
      headers: { ...bearer(app), 'x-user-id': '22222222-2222-4222-8222-222222222222' },
      payload: { status: 'applied' },
    });

    const { received } = res.json();
    expect(received).toMatchObject({ url: '/favorites/abc', method: 'PATCH', body: { status: 'applied' } });
    expect(received.headers['x-user-id']).toBe(ANE);
    expect(received.headers.authorization).toBeUndefined();
  });

  it.each([
    ['signed with another secret', async () => {
      const other = await buildApp({ services: services(), jwtSecret: 'another-secret' });
      return other.jwt.sign({ sub: ANE });
    }],
    ['expired', async (app) => app.jwt.sign({ sub: ANE, exp: Math.floor(Date.now() / 1000) - 60 })],
    ['without a user id', async (app) => app.jwt.sign({ name: 'Ane' })],
    ['with a user id that is not a uuid', async (app) => app.jwt.sign({ sub: 'ane' })],
  ])('refuses a token %s', async (_, makeToken) => {
    const app = await gateway();
    const token = await makeToken(app);
    const res = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `Bearer ${token}` } });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
    expect(calls).toEqual([]);
  });
});

describe('routes that are not public', () => {
  it.each(['/api/internal/match', '/api/users', '/internal/match', '/health'])('answers 404 for %s', async (url) => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect(calls).toEqual([]);
  });

  // app.inject() and fetch() resolve "..", so these are sent as they are with node:http.
  it.each(['/api/grants/../internal/match', '/api/grants/%2e%2e/internal/match', '/api/grants/%2E%2E%2Finternal', '/api/graphql/../internal/match'])(
    'refuses dot segments in %s',
    async (path) => {
      const app = await gateway();
      await app.listen({ host: '127.0.0.1', port: 0 });
      const status = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: app.server.address().port, path }, (res) => {
          res.resume();
          resolve(res.statusCode);
        }).on('error', reject);
      });
      await app.close();

      expect(status).toBe(400);
      expect(calls).toEqual([]);
    },
  );
});

describe('a service that is down', () => {
  it('answers 503 SERVICE_UNAVAILABLE naming the service', async () => {
    const app = await buildApp({
      services: { 'users-service': urlOf(users), 'search-service': 'http://127.0.0.1:1' },
      jwtSecret: SECRET,
    });
    const res = await app.inject({ method: 'GET', url: '/api/grants/search?q=x' });

    expect(res.statusCode).toBe(503);
    expect(res.json().error).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: 'search-service is not available, try again later',
    });
  });
});

describe('a service that is restarting', () => {
  it('answers 503, never 404, when the service closes the connection without answering', async () => {
    // What a container being stopped or recreated does to a request in flight.
    const dropping = http.createServer((req, res) => req.socket.destroy());
    await new Promise((resolve) => dropping.listen(0, '127.0.0.1', resolve));
    const app = await buildApp({
      services: { 'users-service': urlOf(users), 'search-service': `http://127.0.0.1:${dropping.address().port}` },
      jwtSecret: SECRET,
    });
    const res = await app.inject({ method: 'GET', url: '/api/grants/942109' });
    await app.close();
    dropping.close();

    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('rate limit', () => {
  it('limits /api/auth more strictly than the other routes', async () => {
    const app = await gateway({ rateLimit: { max: 5, timeWindow: '1 minute' }, authRateLimit: { max: 2, timeWindow: '1 minute' } });
    const login = () => app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });

    expect((await login()).statusCode).toBe(200);
    expect((await login()).statusCode).toBe(200);
    const res = await login();
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');

    // Other routes still have their own, larger allowance.
    for (let i = 0; i < 5; i++) {
      expect((await app.inject({ method: 'GET', url: '/api/grants/search?q=x' })).statusCode).toBe(200);
    }
    expect((await app.inject({ method: 'GET', url: '/api/grants/search?q=x' })).statusCode).toBe(429);
  });
});

describe('assistant (task 3.5)', () => {
  it('needs a session and forwards the user id to search-service', async () => {
    const app = await gateway();
    const payload = { bdns_code: '936969', question: '¿Pueden pedirla estudiantes de máster?' };
    expect((await app.inject({ method: 'POST', url: '/api/assistant/chat', payload })).statusCode).toBe(401);

    const res = await app.inject({ method: 'POST', url: '/api/assistant/chat?stream=true', headers: bearer(app), payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().received).toMatchObject({
      service: 'search-service',
      method: 'POST',
      url: '/assistant/chat?stream=true',
      body: payload,
    });
    expect(res.json().received.headers['x-user-id']).toBe(ANE);
  });

  it('has its own, lower rate limit', async () => {
    const app = await gateway({ assistantRateLimit: { max: 2, timeWindow: '1 minute' } });
    const ask = () =>
      app.inject({ method: 'POST', url: '/api/assistant/chat', headers: bearer(app), payload: { bdns_code: '1', question: '¿Edad?' } });
    expect((await ask()).statusCode).toBe(200);
    expect((await ask()).statusCode).toBe(200);
    const res = await ask();
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
    // The search is not affected.
    expect((await app.inject({ method: 'GET', url: '/api/grants/search?q=x' })).statusCode).toBe(200);
  });
});

describe('OpenAPI and /api/docs', () => {
  it('joins the public routes of both services under /api', async () => {
    const app = await gateway();
    const spec = (await app.inject({ method: 'GET', url: '/api/openapi.json' })).json();

    expect(Object.keys(spec.paths).sort()).toEqual([
      '/api/auth/login', '/api/favorites/{id}', '/api/grants/search', '/api/health', '/api/me',
    ]); // prettier-ignore
    expect(spec.components.schemas.ErrorResponse).toBeDefined();
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(spec.tags.map((t) => t.name)).toEqual(['health', 'me', 'grants']);
  });

  it('documents protected routes with the Bearer token instead of X-User-Id', async () => {
    const app = await gateway();
    const { paths } = (await app.inject({ method: 'GET', url: '/api/openapi.json' })).json();

    expect(paths['/api/me'].get.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/api/me'].get.parameters).toBeUndefined();
    expect(paths['/api/favorites/{id}'].delete.parameters.map((p) => p.name)).toEqual(['id']);
    expect(paths['/api/grants/search'].get.security).toBeUndefined();
  });

  it('still opens when a service is down, with a note', async () => {
    const app = await buildApp({
      services: { 'users-service': urlOf(users), 'search-service': 'http://127.0.0.1:1' },
      jwtSecret: SECRET,
    });
    const spec = (await app.inject({ method: 'GET', url: '/api/openapi.json' })).json();

    expect(spec.paths['/api/me']).toBeDefined();
    expect(spec.paths['/api/grants/search']).toBeUndefined();
    expect(spec.info.description).toContain('search-service is not available');
  });

  it('serves Swagger UI on /api/docs with the joined spec', async () => {
    const app = await gateway();
    const page = await app.inject({ method: 'GET', url: '/api/docs/' });
    const json = await app.inject({ method: 'GET', url: '/api/docs/json' });

    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(Object.keys(json.json().paths)).toContain('/api/grants/search');
  });
});

describe('GraphQL (task 4.7)', () => {
  it('forwards /api/graphql to search-service, without a session', async () => {
    const app = await gateway();
    const payload = { query: '{ grant(bdnsCode: "1") { title } }' };
    const res = await app.inject({ method: 'POST', url: '/api/graphql', payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().received).toMatchObject({ service: 'search-service', method: 'POST', url: '/graphql', body: payload });
    const page = await app.inject({ method: 'GET', url: '/api/graphql' });
    expect(page.json().received).toMatchObject({ service: 'search-service', method: 'GET', url: '/graphql' });
  });

  it('shares the general rate limit', async () => {
    const app = await gateway({ rateLimit: { max: 2, timeWindow: '1 minute' } });
    const ask = () => app.inject({ method: 'POST', url: '/api/graphql', payload: { query: '{ __typename }' } });
    expect((await ask()).statusCode).toBe(200);
    expect((await ask()).statusCode).toBe(200);
    const res = await ask();
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
  });
});
