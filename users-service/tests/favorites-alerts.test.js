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
  return app.inject({ method, url, headers: { 'x-user-id': user }, payload });
}

function save(grant_id, extra = {}, user = ANE) {
  return call('POST', '/favorites', { user, payload: { grant_id, title_snapshot: `Ayuda ${grant_id}`, ...extra } });
}

const MISSING = '99999999-9999-4999-8999-999999999999';

describe('favorites', () => {
  it('saves a grant with status "interested" by default', async () => {
    const res = await save('939853', { deadline_snapshot: '2026-12-01' });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      grant_id: '939853',
      title_snapshot: 'Ayuda 939853',
      deadline_snapshot: '2026-12-01',
      status: 'interested',
      notes: null,
    });
  });

  it('lists the closest deadline first and grants without a deadline last', async () => {
    await save('1', { deadline_snapshot: null });
    await save('2', { deadline_snapshot: '2027-01-15' });
    await save('3', { deadline_snapshot: '2026-12-01' });

    const res = await call('GET', '/favorites');
    expect(res.json().favorites.map((f) => f.grant_id)).toEqual(['3', '2', '1']);
  });

  it('refuses to save the same grant twice', async () => {
    await save('939853');
    const res = await save('939853');

    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ALREADY_SAVED');
  });

  it('changes the status and the notes, and clears the notes with null', async () => {
    const { id } = (await save('939853')).json();

    let res = await call('PATCH', `/favorites/${id}`, { payload: { status: 'applying', notes: 'Falta el certificado' } });
    expect(res.json()).toMatchObject({ status: 'applying', notes: 'Falta el certificado' });

    res = await call('PATCH', `/favorites/${id}`, { payload: { notes: null } });
    expect(res.json()).toMatchObject({ status: 'applying', notes: null });
  });

  it('deletes a saved grant', async () => {
    const { id } = (await save('939853')).json();

    expect((await call('DELETE', `/favorites/${id}`)).statusCode).toBe(204);
    expect((await call('GET', '/favorites')).json().favorites).toEqual([]);
    expect((await call('DELETE', `/favorites/${id}`)).statusCode).toBe(404);
  });

  it("never shows or changes another user's saved grants", async () => {
    const { id } = (await save('939853')).json(); // Ane's

    expect((await call('GET', '/favorites', { user: JON })).json().favorites).toEqual([]);
    expect((await call('PATCH', `/favorites/${id}`, { user: JON, payload: { status: 'applied' } })).statusCode).toBe(404);
    expect((await call('DELETE', `/favorites/${id}`, { user: JON })).statusCode).toBe(404);
    expect(db.favorites[0].status).toBe('interested');
  });

  it('answers 404 USER_NOT_FOUND when the user no longer exists', async () => {
    const res = await save('939853', {}, MISSING);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('USER_NOT_FOUND');
  });

  it.each([
    ['a code that is not a BDNS code', { grant_id: 'abc', title_snapshot: 'x' }],
    ['no title', { grant_id: '1' }],
    ['an unknown status', { grant_id: '1', title_snapshot: 'x', status: 'won' }],
    ['a bad date', { grant_id: '1', title_snapshot: 'x', deadline_snapshot: '15/12/2026' }],
  ])('rejects %s with 422', async (_, payload) => {
    const res = await call('POST', '/favorites', { payload });
    expect(res.statusCode).toBe(422);
  });

  it('rejects an id that is not a uuid and an empty change', async () => {
    expect((await call('PATCH', '/favorites/12', { payload: { status: 'applied' } })).statusCode).toBe(422);
    const { id } = (await save('939853')).json();
    expect((await call('PATCH', `/favorites/${id}`, { payload: {} })).statusCode).toBe(422);
    expect((await call('PATCH', `/favorites/${id}`, { payload: { grant_id: '2' } })).statusCode).toBe(422);
  });
});

describe('alerts', () => {
  it('creates an alert, weekly and without filters by default', async () => {
    const res = await call('POST', '/alerts', { payload: { query_text: ' becas Erasmus ' } });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ query_text: 'becas Erasmus', filters: {}, frequency: 'weekly', last_sent_at: null });
  });

  it('keeps the search filters and lists the newest alert first', async () => {
    const filters = { region: 'País Vasco', beneficiary: 'persona_fisica' };
    await call('POST', '/alerts', { payload: { query_text: 'primera' } });
    await call('POST', '/alerts', { payload: { query_text: 'segunda', filters, frequency: 'daily' } });

    const { alerts } = (await call('GET', '/alerts')).json();
    expect(alerts.map((a) => a.query_text)).toEqual(['segunda', 'primera']);
    expect(alerts[0]).toMatchObject({ filters, frequency: 'daily' });
  });

  it("deletes only the user's own alerts", async () => {
    const { id } = (await call('POST', '/alerts', { payload: { query_text: 'becas' } })).json();

    expect((await call('DELETE', `/alerts/${id}`, { user: JON })).statusCode).toBe(404);
    expect((await call('DELETE', `/alerts/${id}`)).statusCode).toBe(204);
    expect((await call('GET', '/alerts')).json().alerts).toEqual([]);
  });

  it.each([
    ['a one-letter query', { query_text: 'b' }],
    ['a region that is not a community', { query_text: 'becas', filters: { region: 'Bilbao' } }],
    ['an unknown frequency', { query_text: 'becas', frequency: 'monthly' }],
  ])('rejects %s with 422', async (_, payload) => {
    expect((await call('POST', '/alerts', { payload })).statusCode).toBe(422);
  });
});

describe('OpenAPI', () => {
  it('documents every route of task 2.2 with the X-User-Id header', async () => {
    const { paths } = (await app.inject({ method: 'GET', url: '/openapi.json' })).json();

    expect(Object.keys(paths['/me'])).toEqual(['get', 'patch']);
    expect(Object.keys(paths['/favorites'])).toEqual(['get', 'post']);
    expect(Object.keys(paths['/favorites/{id}'])).toEqual(['patch', 'delete']);
    expect(Object.keys(paths['/alerts'])).toEqual(['get', 'post']);
    expect(Object.keys(paths['/alerts/{id}'])).toEqual(['patch', 'delete']);
    expect(Object.keys(paths['/alerts/matches'])).toEqual(['get']);
    expect(Object.keys(paths['/alerts/check'])).toEqual(['post']);
    const header = paths['/favorites'].post.parameters.find((p) => p.in === 'header');
    expect(header).toMatchObject({ name: 'x-user-id', required: true });
  });
});
