import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns 200 when the database answers', async () => {
    const app = await buildApp({ jwtSecret: 'test-secret', db: { query: async () => ({ rows: [] }) } });
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      service: 'users-service',
      checks: { 'users-db': 'ok' },
    });
  });

  it('returns 503 when the database is down', async () => {
    const db = { query: async () => { throw new Error('connection refused'); } };
    const app = await buildApp({ jwtSecret: 'test-secret', db });
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(503);
    expect(res.json().checks['users-db']).toBe('error');
  });

  it('documents /health in the OpenAPI spec', async () => {
    const app = await buildApp({ jwtSecret: 'test-secret', db: { query: async () => ({}) } });
    const res = await app.inject({ method: 'GET', url: '/openapi.json' });

    expect(res.json().paths).toHaveProperty('/health');
  });
});
