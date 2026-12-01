import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// A tiny "client/dist": index.html and one hashed asset, as `vite build` leaves them.
let clientDir;
const services = { 'users-service': 'http://127.0.0.1:1', 'search-service': 'http://127.0.0.1:1' };

beforeAll(() => {
  clientDir = mkdtempSync(join(tmpdir(), 'grantlens-client-'));
  mkdirSync(join(clientDir, 'assets'));
  writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>GrantLens</title>');
  writeFileSync(join(clientDir, 'assets', 'index-abc123.js'), 'console.log(1)');
  mkdirSync(join(clientDir, 'graphiql'));
  writeFileSync(join(clientDir, 'graphiql', 'index.html'), '<!doctype html><title>GraphiQL</title>');
});

afterAll(() => rmSync(clientDir, { recursive: true, force: true }));

function gateway(options = {}) {
  return buildApp({ services, jwtSecret: 'test-secret', clientDir, ...options });
}

describe('web client served by the gateway', () => {
  it('serves index.html on /', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('<title>GrantLens</title>');
  });

  it.each(['/grants/939853', '/mis-ayudas', '/login?next=%2Fmis-ayudas'])(
    'serves index.html on a page of the SPA (%s), so a reload works',
    async (url) => {
      const app = await gateway();
      const res = await app.inject({ method: 'GET', url });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.body).toContain('<title>GrantLens</title>');
    },
  );

  it('serves the built files, cached for good because their names have a hash', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('console.log(1)');
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('serves GraphiQL from the client files, also without the final slash (task 4.7)', async () => {
    const app = await gateway();
    const page = await app.inject({ method: 'GET', url: '/graphiql/' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>GraphiQL</title>');
    const bare = await app.inject({ method: 'GET', url: '/graphiql' });
    expect([bare.statusCode, bare.headers.location]).toEqual([302, '/graphiql/']);
  });

  it('answers 404 to a missing file instead of the HTML page', async () => {
    const app = await gateway();
    const res = await app.inject({ method: 'GET', url: '/assets/missing.js' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it.each([
    ['GET', '/api/nothing'],
    ['GET', '/api'],
    ['POST', '/grants/939853'],
  ])('keeps the JSON 404 for %s %s', async (method, url) => {
    const app = await gateway();
    const res = await app.inject({ method, url });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: `Route ${method} ${url} not found` } });
  });

  it('accepts a relative CLIENT_DIR, as when the gateway runs outside Docker', async () => {
    const app = await gateway({ clientDir: relative(process.cwd(), clientDir) });
    const res = await app.inject({ method: 'GET', url: '/' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>GrantLens</title>');
  });

  it('does not serve the client when it is not built (only the API)', async () => {
    const app = await gateway({ clientDir: undefined });
    const res = await app.inject({ method: 'GET', url: '/mis-ayudas' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});
