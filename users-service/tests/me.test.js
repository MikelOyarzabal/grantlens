import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { ANE, FakeDb, JON } from './fake-db.js';

let db;
let app;

beforeEach(async () => {
  db = new FakeDb();
  app = await buildApp({ db, jwtSecret: 'test-secret', bcryptRounds: 4 });
});

function call(method, url, { user = ANE, payload } = {}) {
  const headers = user ? { 'x-user-id': user } : {};
  return app.inject({ method, url, headers, payload });
}

describe('X-User-Id header (set by the gateway)', () => {
  it.each(['/me', '/favorites', '/alerts'])('is required on %s', async (url) => {
    const res = await call('GET', url, { user: null });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('must be a uuid', async () => {
    const res = await call('GET', '/me', { user: 'ane' });
    expect(res.statusCode).toBe(401);
  });

  it('is not required on the public routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).not.toBe(401);
  });
});

describe('GET /me', () => {
  it('returns the user and their profile', async () => {
    const res = await call('GET', '/me');

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: ANE,
      email: 'ane@example.com',
      name: 'Ane',
      created_at: '2026-11-20T10:00:00.000Z',
      profile: { region: null, beneficiary_type: null, age_range: null, interests: [], language: 'es' },
    });
  });

  it('gives defaults when the user has no profile row', async () => {
    const res = await call('GET', '/me', { user: JON });
    expect(res.json().profile).toEqual({
      region: null, beneficiary_type: null, age_range: null, interests: [], language: 'es',
    }); // prettier-ignore
  });

  it('answers 404 when the user no longer exists', async () => {
    const res = await call('GET', '/me', { user: '33333333-3333-4333-8333-333333333333' });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('USER_NOT_FOUND');
  });
});

describe('PATCH /me', () => {
  it('changes only the fields sent', async () => {
    await call('PATCH', '/me', { payload: { region: 'País Vasco', interests: ['educacion', 'movilidad'] } });
    const res = await call('PATCH', '/me', { payload: { name: ' Ane M. ', beneficiary_type: 'persona_fisica' } });

    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('Ane M.');
    expect(res.json().profile).toEqual({
      region: 'País Vasco', beneficiary_type: 'persona_fisica', age_range: null,
      interests: ['educacion', 'movilidad'], language: 'es',
    }); // prettier-ignore
    expect((await call('GET', '/me')).json()).toEqual(res.json()); // saved
  });

  it('clears a field with null', async () => {
    await call('PATCH', '/me', { payload: { region: 'Galicia' } });
    const res = await call('PATCH', '/me', { payload: { region: null } });

    expect(res.json().profile.region).toBeNull();
  });

  it('creates the profile row of a user who had none', async () => {
    await call('PATCH', '/me', { user: JON, payload: { age_range: '18_25' } });
    expect(db.profiles.find((p) => p.user_id === JON).age_range).toBe('18_25');
  });

  it.each([
    ['an empty body', {}],
    ['only unknown fields', { email: 'otro@example.com' }],
    ['a region that is not a community', { region: 'Bilbao' }],
    ['sin_especificar as beneficiary type', { beneficiary_type: 'sin_especificar' }],
    ['an unknown age range', { age_range: '30' }],
    ['a blank name', { name: '  ' }],
    ['a null name', { name: null }],
    ['an interest that is not in the list', { interests: ['astrologia'] }],
    ['a repeated interest', { interests: ['cultura', 'cultura'] }],
  ])('rejects %s with 422', async (_, payload) => {
    const res = await call('PATCH', '/me', { payload });

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });
});
