// Alerts job and its routes (task 3.3), with the in-memory database and a fake search-service.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckInProgress, SearchUnavailable, checkAlerts, startAlertsScheduler } from '../src/alerts-job.js';
import { buildApp } from '../src/app.js';
import { ANE, DAY, FakeDb, JON } from './fake-db.js';

const SEARCH = 'http://search-service:8000';

function grant(code, extra = {}) {
  return { bdns_code: code, title: `Convocatoria ${code}`, deadline: '2026-12-31', score: 0.7, ...extra };
}

// A fake search-service: answers /internal/match with `results[query_text]` and records the bodies.
function fakeSearch(results = {}) {
  const calls = [];
  const fetchImpl = vi.fn(async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    if (results.down) throw new TypeError('fetch failed');
    if (results.status) return new Response('{}', { status: results.status });
    return new Response(JSON.stringify({ min_score: 0.55, matches: results[body.query_text] ?? [] }), { status: 200 });
  });
  return { fetchImpl, calls };
}

let db;

beforeEach(() => {
  db = new FakeDb();
});

function addAlert(query_text, { user = ANE, frequency = 'daily', filters = {} } = {}) {
  const row = { id: crypto.randomUUID(), user_id: user, query_text, filters, frequency, last_sent_at: null, last_checked_at: null, created_at: db.now() };
  db.alerts.push(row);
  return row;
}

describe('checkAlerts', () => {
  it('asks search-service for each alert and keeps the new grants', async () => {
    const alert = addAlert('becas erasmus', { filters: { region: 'País Vasco' } });
    const { fetchImpl, calls } = fakeSearch({ 'becas erasmus': [grant('100'), grant('200', { deadline: null })] });

    const result = await checkAlerts(db, { searchUrl: SEARCH, fetchImpl });

    expect(result).toEqual({ checked: 1, newMatches: 2 });
    expect(calls[0].url).toBe(`${SEARCH}/internal/match`);
    // First check: from 7 days before the alert was created.
    expect(calls[0].body).toEqual({
      query_text: 'becas erasmus',
      filters: { region: 'País Vasco' },
      since: new Date(alert.created_at.getTime() - 7 * DAY).toISOString(),
      limit: 20,
    });
    expect(db.matches.map((m) => [m.grant_id, m.title_snapshot, m.deadline_snapshot])).toEqual([
      ['100', 'Convocatoria 100', '2026-12-31'],
      ['200', 'Convocatoria 200', null],
    ]);
    expect(alert.last_checked_at).not.toBeNull();
    expect(alert.last_sent_at).not.toBeNull();
    expect(db.locked).toBe(false); // released
  });

  it('never saves the same grant twice for an alert, and asks only for what is new since the last check', async () => {
    const alert = addAlert('becas erasmus');
    const { fetchImpl, calls } = fakeSearch({ 'becas erasmus': [grant('100')] });
    await checkAlerts(db, { searchUrl: SEARCH, fetchImpl });
    const firstCheck = alert.last_checked_at;

    db.advance(DAY);
    const again = await checkAlerts(db, { searchUrl: SEARCH, fetchImpl });

    expect(again).toEqual({ checked: 1, newMatches: 0 });
    expect(db.matches).toHaveLength(1);
    expect(calls[1].body.since).toBe(firstCheck.toISOString());
  });

  it('runs daily alerts once a day and weekly ones once a week', async () => {
    const daily = addAlert('diaria', { frequency: 'daily' });
    const weekly = addAlert('semanal', { frequency: 'weekly' });
    const { fetchImpl, calls } = fakeSearch();
    const checked = async () => {
      const before = calls.length;
      await checkAlerts(db, { searchUrl: SEARCH, fetchImpl });
      return calls.slice(before).map((c) => c.body.query_text);
    };

    expect(await checked()).toEqual(['diaria', 'semanal']); // never checked: both due
    db.advance(15 * 60 * 1000);
    expect(await checked()).toEqual([]); // 15 minutes later: nothing due
    db.advance(DAY);
    expect(await checked()).toEqual(['diaria']);
    db.advance(6 * DAY);
    expect(await checked()).toEqual(['diaria', 'semanal']);
    expect([daily, weekly].every((a) => a.last_checked_at)).toBe(true);
  });

  it('never runs twice at once', async () => {
    addAlert('becas');
    db.locked = true; // another check (the timer, or "Comprobar ahora") holds the lock
    await expect(checkAlerts(db, { searchUrl: SEARCH, fetchImpl: fakeSearch().fetchImpl })).rejects.toBeInstanceOf(
      CheckInProgress,
    );
  });

  it('stops when search-service is down, and the alerts stay due', async () => {
    const alert = addAlert('becas');
    await expect(checkAlerts(db, { searchUrl: SEARCH, fetchImpl: fakeSearch({ down: true }).fetchImpl })).rejects.toBeInstanceOf(
      SearchUnavailable,
    );
    await expect(checkAlerts(db, { searchUrl: SEARCH, fetchImpl: fakeSearch({ status: 503 }).fetchImpl })).rejects.toBeInstanceOf(
      SearchUnavailable,
    );
    expect(alert.last_checked_at).toBeNull();
    expect(db.locked).toBe(false);
  });
});

describe('the scheduler', () => {
  afterEach(() => vi.useRealTimers());

  it('checks shortly after start-up and then every 15 minutes', async () => {
    vi.useFakeTimers();
    addAlert('becas', { frequency: 'daily' });
    const { fetchImpl } = fakeSearch();
    vi.stubGlobal('fetch', fetchImpl);
    const log = { info: vi.fn(), warn: vi.fn() };
    const stop = startAlertsScheduler(db, { searchUrl: SEARCH, log });

    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // the first check
    db.advance(DAY);
    await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(2); // due again a day later
    stop();
    vi.unstubAllGlobals();
  });
});

describe('alert routes', () => {
  let app;
  let search;

  beforeEach(async () => {
    search = fakeSearch({ 'becas erasmus': [grant('100', { score: 0.8 }), grant('200', { score: 0.6 })], 'empleo': [grant('300')] });
    app = await buildApp({ db, jwtSecret: 'test-secret', bcryptRounds: 4, searchUrl: SEARCH, fetchImpl: search.fetchImpl });
  });

  function call(method, url, { user = ANE, payload } = {}) {
    return app.inject({ method, url, headers: { 'x-user-id': user }, payload });
  }

  it('"Comprobar ahora" runs only the user\'s alerts and lists their new grants', async () => {
    await call('POST', '/alerts', { payload: { query_text: 'becas erasmus' } });
    await call('POST', '/alerts', { user: JON, payload: { query_text: 'empleo' } });

    const res = await call('POST', '/alerts/check');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ checked: 1, new_matches: 2 });
    expect(search.calls.map((c) => c.body.query_text)).toEqual(['becas erasmus']);

    expect((await call('GET', '/alerts/matches/count')).json()).toEqual({ unseen: 2 });
    const { matches } = (await call('GET', '/alerts/matches?unseen=true')).json();
    expect(matches.map((m) => m.grant_id)).toEqual(['100', '200']); // one check: best score first
    expect(matches[0]).toMatchObject({ query_text: 'becas erasmus', seen_at: null });
    expect((await call('GET', '/alerts/matches', { user: JON })).json().matches).toEqual([]);
  });

  it('marks a match as seen (only the owner can)', async () => {
    await call('POST', '/alerts', { payload: { query_text: 'becas erasmus' } });
    await call('POST', '/alerts/check');
    const [first] = (await call('GET', '/alerts/matches?unseen=true')).json().matches;

    expect((await call('PATCH', `/alerts/matches/${first.id}`, { user: JON, payload: { seen: true } })).statusCode).toBe(404);
    const res = await call('PATCH', `/alerts/matches/${first.id}`, { payload: { seen: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json().seen_at).not.toBeNull();
    expect((await call('GET', '/alerts/matches/count')).json()).toEqual({ unseen: 1 });
    expect((await call('GET', '/alerts/matches?unseen=true')).json().matches).toHaveLength(1);
    expect((await call('GET', '/alerts/matches')).json().matches).toHaveLength(2); // all, seen too
  });

  it('marks every new grant as seen, only the user\'s own', async () => {
    await call('POST', '/alerts', { payload: { query_text: 'becas erasmus' } });
    await call('POST', '/alerts', { user: JON, payload: { query_text: 'empleo' } });
    await call('POST', '/alerts/check');
    await call('POST', '/alerts/check', { user: JON });

    const res = await call('POST', '/alerts/matches/seen');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ updated: 2 });
    expect((await call('GET', '/alerts/matches/count')).json()).toEqual({ unseen: 0 });
    expect((await call('GET', '/alerts/matches/count', { user: JON })).json()).toEqual({ unseen: 1 });
    expect((await call('POST', '/alerts/matches/seen')).json()).toEqual({ updated: 0 });
  });

  it('changes the frequency of an alert', async () => {
    const { id } = (await call('POST', '/alerts', { payload: { query_text: 'becas' } })).json();
    const res = await call('PATCH', `/alerts/${id}`, { payload: { frequency: 'daily' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ frequency: 'daily', last_checked_at: null });
    expect((await call('PATCH', `/alerts/${id}`, { payload: { frequency: 'hourly' } })).statusCode).toBe(422);
    expect((await call('PATCH', `/alerts/${id}`, { user: JON, payload: { frequency: 'daily' } })).statusCode).toBe(404);
  });

  it('removing an alert removes its matches', async () => {
    const { id } = (await call('POST', '/alerts', { payload: { query_text: 'becas erasmus' } })).json();
    await call('POST', '/alerts/check');
    await call('DELETE', `/alerts/${id}`);
    expect((await call('GET', '/alerts/matches/count')).json()).toEqual({ unseen: 0 });
  });

  it('answers 409 while a check is running and 503 when search-service is down', async () => {
    await call('POST', '/alerts', { payload: { query_text: 'becas erasmus' } });
    db.locked = true;
    const busy = await call('POST', '/alerts/check');
    expect(busy.statusCode).toBe(409);
    expect(busy.json().error.code).toBe('CHECK_IN_PROGRESS');
    db.locked = false;

    const down = await buildApp({ db, jwtSecret: 'test-secret', searchUrl: SEARCH, fetchImpl: fakeSearch({ down: true }).fetchImpl });
    const res = await down.inject({ method: 'POST', url: '/alerts/check', headers: { 'x-user-id': ANE } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('SERVICE_UNAVAILABLE');
  });
});
