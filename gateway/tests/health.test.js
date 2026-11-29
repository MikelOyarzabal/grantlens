import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { ingestWarnings } from '../src/health.js';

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

const NOW = new Date('2026-11-17T12:00:00Z'); // 8 hours after the load in the answers below

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));

function searchOk(lastIngestOkAt) {
  return { status: 'ok', checks: { 'grants-db': 'ok', qdrant: 'ok' }, last_ingest_ok_at: lastIngestOkAt };
}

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

  it('is degraded (still 200) when the last successful load is more than 48 hours old', async () => {
    stubFetch({
      'http://users-service:3001/health': { status: 'ok', checks: {} },
      'http://search-service:8000/health': searchOk('2026-11-15T08:00:00Z'), // 52 h before NOW
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('degraded');
    expect(res.json().warnings).toEqual(['La última carga de datos correcta fue hace 52 h (más de 48 h)']);
    expect(res.json().last_ingest_ok_at).toBe('2026-11-15T08:00:00Z');
  });

  it('is still ok at exactly 48 hours, and degraded when there has been no successful load', async () => {
    expect(ingestWarnings('2026-11-15T12:00:00Z', NOW.getTime())).toEqual([]);
    stubFetch({
      'http://users-service:3001/health': { status: 'ok', checks: {} },
      'http://search-service:8000/health': searchOk(null),
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.json()).toMatchObject({ status: 'degraded', warnings: ['No hay ninguna carga de datos correcta todavía'] });
  });

  it('says error, not degraded, when a service is down', async () => {
    stubFetch({
      'http://users-service:3001/health': new TypeError('fetch failed'),
      'http://search-service:8000/health': searchOk('2026-11-01T00:00:00Z'),
    });
    const app = await buildApp({ services, jwtSecret: 'test-secret' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().status).toBe('error');
    expect(res.json().warnings).toBeUndefined();
  });
});
