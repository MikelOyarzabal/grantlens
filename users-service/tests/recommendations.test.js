// GET /me/recommendations ("Convocatorias para ti"), with the in-memory database and a fake
// search-service.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { ANE, FakeDb } from './fake-db.js';

const SEARCH = 'http://search-service:8000';

function recommendation(code, extra = {}) {
  return {
    bdns_code: code, title: `Convocatoria ${code}`, issuing_body: 'Organismo', region: 'País Vasco',
    deadline: '2026-12-31', status: 'open', score: 0.7, snippet: 'Texto', has_summary: true,
    variant_count: 0, interests: ['educacion'], reason: 'Por tu interés en Educación y becas · En País Vasco',
    ...extra,
  }; // prettier-ignore
}

// A fake search-service: answers /internal/recommend with `answer` and records the bodies.
function fakeSearch(answer = { recommendations: [] }) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    if (answer.down) throw new TypeError('fetch failed');
    if (answer.status) return new Response('{}', { status: answer.status });
    return new Response(JSON.stringify({ min_score: 0.55, national_only: false, queries: [], ...answer }), {
      status: 200,
    });
  });
  return { fetchImpl, calls };
}

let db;

beforeEach(() => {
  db = new FakeDb();
});

async function appWith(search) {
  return buildApp({ db, jwtSecret: 'test-secret', bcryptRounds: 4, searchUrl: SEARCH, fetchImpl: search.fetchImpl });
}

function setProfile(changes) {
  Object.assign(db.profiles.find((p) => p.user_id === ANE), changes);
}

function get(app, user = ANE) {
  return app.inject({ method: 'GET', url: '/me/recommendations', headers: user ? { 'x-user-id': user } : {} });
}

describe('GET /me/recommendations', () => {
  it('asks search-service with the profile and returns its recommendations', async () => {
    setProfile({ region: 'País Vasco', beneficiary_type: 'persona_fisica', age_range: '18_25', interests: ['educacion', 'movilidad'] });
    const search = fakeSearch({ recommendations: [recommendation('100'), recommendation('200')] });
    const res = await get(await appWith(search));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', national_only: false });
    expect(res.json().recommendations.map((r) => r.bdns_code)).toEqual(['100', '200']);
    expect(res.json().recommendations[0]).toEqual(recommendation('100'));
    expect(search.calls).toEqual([
      {
        url: `${SEARCH}/internal/recommend`,
        body: { interests: ['educacion', 'movilidad'], region: 'País Vasco', beneficiary: 'persona_fisica', age_range: '18_25', limit: 5 },
      },
    ]); // prettier-ignore
  });

  it('never sends the name or the email', async () => {
    setProfile({ interests: ['cultura'] });
    const search = fakeSearch();
    await get(await appWith(search));

    const sent = JSON.stringify(search.calls[0].body);
    expect(sent).not.toContain('ane@example.com');
    expect(sent).not.toContain('Ane');
  });

  it('says the profile is empty without interests, and does not call search-service', async () => {
    setProfile({ region: 'País Vasco' });
    const search = fakeSearch();
    const res = await get(await appWith(search));

    expect(res.json()).toEqual({ status: 'empty_profile', national_only: false, recommendations: [] });
    expect(search.calls).toEqual([]);
  });

  it('ignores interests saved before the fixed list', async () => {
    setProfile({ interests: ['erasmus', 'cultura'] });
    const search = fakeSearch();
    await get(await appWith(search));
    expect(search.calls[0].body.interests).toEqual(['cultura']);

    setProfile({ interests: ['erasmus'] });
    expect((await get(await appWith(search))).json().status).toBe('empty_profile');
  });

  it('says when there is no clear recommendation, and when only grants of the State are searched', async () => {
    setProfile({ interests: ['cultura'] });
    const res = await get(await appWith(fakeSearch({ recommendations: [] })));

    expect(res.json()).toEqual({ status: 'no_clear_results', national_only: true, recommendations: [] });
  });

  it.each([
    ['is not reachable', { down: true }],
    ['answers 500', { status: 500 }],
  ])('answers 503 when search-service %s', async (_, answer) => {
    setProfile({ interests: ['cultura'] });
    const res = await get(await appWith(fakeSearch(answer)));

    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('needs the X-User-Id header', async () => {
    const res = await get(await appWith(fakeSearch()), null);
    expect(res.statusCode).toBe(401);
  });
});
