import { afterEach, describe, it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';

const services = {
  'users-service': 'http://users-service:3001',
  'search-service': 'http://search-service:8000',
};

// Fake fetch: answers each service's /health from a table of { url: body | Error }.
function stubFetch(answers) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const answer = answers[url];
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer), { status: answer.status === 'ok' ? 200 : 503 });
  }));
}

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/health', () => {
  it('returns 200 when every service is ok', async () => {
    stubFetch({
      'http://users-service:3001/health': { status: 'ok', checks: { 'users-db': 'ok' } },
      'http://search-service:8000/health': {
        status: 'ok',
        checks: { 'grants-db': 'ok', qdrant: 'ok' },
        last_ingest_ok_at: '2026-11-17T03:58:00Z',
      },
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      services: {
        gateway: { status: 'ok' },
        'users-service': { status: 'ok', checks: { 'users-db': 'ok' } },
        'search-service': { status: 'ok', checks: { 'grants-db': 'ok', qdrant: 'ok' } },
      },
      last_ingest_ok_at: '2026-11-17T03:58:00Z',
    });
  });

  it('returns 503 and marks the service when one is unreachable', async () => {
    stubFetch({
      'http://users-service:3001/health': { status: 'ok', checks: {} },
      'http://search-service:8000/health': new TypeError('fetch failed'),
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().services['search-service']).toEqual({ status: 'error', error: 'unreachable' });
    expect(res.json().last_ingest_ok_at).toBeNull(); // unknown while search-service is down
  });

  it('returns 503 when a service reports a failing dependency', async () => {
    stubFetch({
      'http://users-service:3001/health': { status: 'error', checks: { 'users-db': 'error' } },
      'http://search-service:8000/health': { status: 'ok', checks: {} },
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().services['users-service'].checks).toEqual({ 'users-db': 'error' });
  });
});
