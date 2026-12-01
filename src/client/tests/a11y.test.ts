// Accessibility audit of every view with axe-core (task 4.1).
//
// Each test opens a page of the real app (index.html's header, menu and footer, and main.ts's
// routes) with a fake API, and fails if axe finds a WCAG 2.x A/AA violation in the whole document.
//
// jsdom does not lay out or paint the page, so axe cannot check colour contrast here
// ("color-contrast" is reported as incomplete, never as a violation). Contrast is checked in a
// real browser: see docs/frontend-review.md, "axe-core in Chrome (task 4.1)".
import axe from 'axe-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert, AlertMatch, Favorite, GrantDetail, RecommendationsResponse, SearchResult } from '../src/api.ts';
import { navigate } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { aneSession, settle } from './helpers.ts';
import INDEX_HTML from '../index.html?raw';

// ---------- fake API ----------

const SUMMARY = [
  '- Qué es: Becas de movilidad Erasmus+ para el curso 2026-2027.',
  '- Para quién: Estudiantes de grado y máster de la universidad.',
  '- Cuánto: Hasta 600.000 € en total.',
  '- Plazo: Hasta el 31/12/2026.',
  '- Requisitos clave: Estar matriculado y tener un acuerdo de estudios.',
].join('\n');

function grant(extra: Partial<GrantDetail> = {}): GrantDetail {
  return {
    bdns_code: '942109',
    title: 'Becas de movilidad Erasmus+ 2026-2027',
    issuing_body: 'Universidad del País Vasco',
    region: 'País Vasco',
    beneficiary_types: ['persona_fisica'],
    budget_eur: 600000,
    open_date: '2026-11-01',
    deadline: '2026-12-31',
    deadline_text: null,
    status: 'open',
    source_url: 'https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/942109',
    boe_id: null,
    purpose: 'Educación',
    regulatory_bases: 'Resolución de bases de movilidad',
    regulatory_bases_url: 'https://example.org/bases',
    application_url: 'https://sede.example.org/solicitud',
    extract: 'Primer apartado.\n'.repeat(120), // long: folded in <details>
    text_source: 'extract',
    assistant_enabled: true,
    ai_summary: SUMMARY,
    ai_summary_model: 'ollama:qwen3:8b',
    ai_summary_at: '2026-11-22T18:00:00Z',
    updated_at: '2026-11-20T10:00:00Z',
    variants: [],
    ...extra,
  };
}

const RESULTS: SearchResult[] = [
  ['942109', 'Becas de movilidad Erasmus+ 2026-2027', 'open', '2026-12-31', true],
  ['936011', 'Ayudas al transporte de estudiantes', 'unknown', null, false],
  ['935000', 'Becas de comedor escolar', 'closed', '2026-10-01', true],
].map(([bdns_code, title, status, deadline, has_summary]) => ({
  bdns_code: bdns_code as string,
  title: title as string,
  issuing_body: 'Ayuntamiento de Bilbao',
  region: 'País Vasco',
  deadline: deadline as string | null,
  status: status as SearchResult['status'],
  score: 0.71,
  snippet: 'Fragmento más relevante de la convocatoria…',
  has_summary: has_summary as boolean,
  variant_count: bdns_code === '942109' ? 2 : 0, // task 4.6: "y 2 más de la misma convocatoria"
}));

const FAVORITES: Favorite[] = [
  ['f1', '942109', 'Becas de movilidad Erasmus+', '2026-11-27', 'interested', null],
  ['f2', '936011', 'Ayudas al transporte', null, 'applying', 'Pedir el certificado de empadronamiento'],
  ['f3', '935000', 'Becas de comedor', '2026-10-01', 'discarded', null],
].map(([id, grant_id, title_snapshot, deadline_snapshot, status, notes]) => ({
  id: `${id}f1f1f1-1111-4111-8111-111111111111`,
  grant_id: grant_id as string,
  title_snapshot: title_snapshot as string,
  deadline_snapshot: deadline_snapshot as string | null,
  status: status as Favorite['status'],
  notes: notes as string | null,
  saved_at: '2026-11-21T10:00:00Z',
}));

const ALERTS: Alert[] = [
  {
    id: 'a1a1a1a1-1111-4111-8111-111111111111',
    query_text: 'becas para estudiantes universitarios',
    filters: { region: 'País Vasco' },
    frequency: 'weekly',
    last_sent_at: null,
    last_checked_at: '2026-11-23T10:00:00Z',
    created_at: '2026-11-20T10:00:00Z',
  },
];

const MATCHES: AlertMatch[] = ['942109', '936011'].map((grant_id, i) => ({
  id: `m${i}m1m1m1-1111-4111-8111-111111111111`,
  alert_id: ALERTS[0].id,
  query_text: ALERTS[0].query_text,
  grant_id,
  title_snapshot: RESULTS[i].title,
  deadline_snapshot: RESULTS[i].deadline,
  matched_at: '2026-11-23T10:00:00Z',
  seen_at: null,
}));

const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

function ndjson(events: object[]): Response {
  const bytes = new TextEncoder().encode(events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
}

interface Api {
  grant?: GrantDetail | 404;
  results?: SearchResult[];
  searchDown?: boolean;
  unclear?: boolean; // no result reaches the minimum score (task 4.2)
  favorites?: Favorite[];
  recommendations?: RecommendationsResponse;
}
let api: Api = {};

const RECOMMENDATIONS: RecommendationsResponse = {
  status: 'ok',
  national_only: true,
  recommendations: RESULTS.slice(0, 2).map((r) => ({
    ...r,
    interests: ['educacion'],
    reason: 'Por tu interés en Educación y becas · De ámbito estatal',
  })),
};

function fakeFetch(url: string, init?: RequestInit): Response {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api/, '');
  if (path.startsWith('/grants/search')) {
    if (api.searchDown) return json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'search-service' } });
    if (api.unclear) {
      const approximate = url.includes('approximate=true');
      return json(200, { query: 'q', results: approximate ? RESULTS : [], min_score: 0.52, approximate, approximate_available: !approximate });
    }
    return json(200, { query: 'q', results: api.results ?? RESULTS });
  }
  if (path.startsWith('/grants/')) {
    return api.grant === 404 ? json(404, { error: { code: 'NOT_FOUND', message: 'No grant' } }) : json(200, api.grant ?? grant());
  }
  if (path === '/favorites' && method === 'GET') return json(200, { favorites: api.favorites ?? FAVORITES });
  if (path === '/alerts' && method === 'GET') return json(200, { alerts: ALERTS });
  if (path.startsWith('/alerts/matches/count')) return json(200, { unseen: MATCHES.length });
  if (path.startsWith('/alerts/matches')) return json(200, { matches: MATCHES });
  if (path === '/me/recommendations') return json(200, api.recommendations ?? RECOMMENDATIONS);
  if (path === '/me') {
    const profile = { region: 'País Vasco', beneficiary_type: 'persona_fisica', age_range: '18_25', interests: ['educacion', 'movilidad'], language: 'es' };
    return json(200, { ...aneSession().user, profile });
  }
  if (path.startsWith('/assistant/chat')) {
    return ndjson([
      { type: 'start', fragments: [{ number: 1, chunk_index: 0, text: 'Pueden solicitarla los estudiantes de grado y máster.', score: 0.8 }], source_url: 'https://x' },
      { type: 'delta', text: 'Está dirigida a estudiantes de grado y máster [1].' },
      { type: 'done' },
    ]);
  }
  return json(500, { error: { code: 'INTERNAL_ERROR', message: `not faked: ${method} ${path}` } });
}

// ---------- the real page ----------

// index.html's <body> without the script: main.ts is imported below instead.
const BODY = INDEX_HTML.match(/<body>([\s\S]*)<\/body>/)![1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

beforeAll(async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => fakeFetch(url, init)));
  document.documentElement.lang = 'es';
  document.body.innerHTML = BODY;
  history.replaceState(null, '', '/');
  await import('../src/main.ts'); // header session links, alert badge and router, as in the app
  await settle();
});

afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  api = {};
  clearSession();
});

async function open(path: string): Promise<void> {
  await navigate(path);
  for (let i = 0; i < 4; i++) await settle();
}

// The violations as readable text, so a failing test says what to fix.
async function violations(): Promise<string[]> {
  const result = await axe.run(document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    rules: { 'color-contrast': { enabled: false } }, // needs a rendered page: checked in Chrome
  });
  return result.violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id} (${v.impact}): ${v.help}\n    at ${n.target.join(' ')}\n    ${n.failureSummary}`),
  );
}

function login(): void {
  saveSession(aneSession());
}

// ---------- the views ----------

describe('accessibility (axe-core)', () => {
  it('search, before searching', async () => {
    await open('/');
    expect(document.querySelector('main h1')).not.toBeNull();
    expect(await violations()).toEqual([]);
  });

  it('search with results and the filters open', async () => {
    await open('/?q=becas+erasmus&region=Pa%C3%ADs+Vasco');
    expect(document.querySelectorAll('.grant-card').length).toBe(3);
    expect(document.querySelector('details[open]')).not.toBeNull(); // a filter is set
    expect(await violations()).toEqual([]);
  });

  it('search with no results, and with the service down', async () => {
    api = { results: [] };
    await open('/?q=xqzwv+plutonio');
    expect(await violations()).toEqual([]);

    api = { searchDown: true };
    await open('/?q=becas+de+comedor');
    expect(document.body.textContent).toContain('no está disponible');
    expect(await violations()).toEqual([]);
  });

  it('search with no clear results, and its approximate results', async () => {
    api = { unclear: true };
    await open('/?q=xqzwv+plutonio+marciano');
    expect(document.querySelector('[data-approximate]')).not.toBeNull();
    expect(await violations()).toEqual([]);

    document.querySelector<HTMLButtonElement>('[data-approximate]')!.click();
    for (let i = 0; i < 3; i++) await settle();
    expect(document.querySelectorAll('.chip--low-relevance').length).toBe(3);
    expect(await violations()).toEqual([]);
  });

  it('grant detail with the AI summary, logged out', async () => {
    await open('/grants/942109');
    expect(document.querySelector('main h1')!.textContent).toBe('Becas de movilidad Erasmus+ 2026-2027');
    expect(document.body.textContent).toContain('Resumen generado por IA');
    expect(await violations()).toEqual([]);
  });

  it('grant detail logged in, with an assistant answer and its fragments open', async () => {
    login();
    await open('/grants/942109');
    const form = document.querySelector<HTMLFormElement>('.assistant-form')!;
    form.querySelector<HTMLInputElement>('input')!.value = '¿Pueden pedirla los estudiantes de máster?';
    form.requestSubmit();
    for (let i = 0; i < 6; i++) await settle();
    expect(document.querySelector('.assistant-answer')!.textContent).toContain('[1]');
    document.querySelectorAll('details').forEach((d) => (d.open = true));
    expect(await violations()).toEqual([]);
  });

  it('grant detail logged in, on a server without an LLM (LLM_PROVIDER=none)', async () => {
    login();
    api = { grant: grant({ assistant_enabled: false }) };
    await open('/grants/942109');
    expect(document.querySelector('.assistant-disabled')).not.toBeNull();
    expect(document.body.textContent).toContain('Resumen generado por IA');
    expect(await violations()).toEqual([]);
  });

  it('search results with "y 2 más", and a detail with the other grants of the same call', async () => {
    await open('/?q=becas+erasmus');
    expect(document.querySelector('.grant-card-variants')!.textContent).toBe('y 2 más de la misma convocatoria');
    expect(await violations()).toEqual([]);

    api = {
      grant: grant({
        variants: [
          { bdns_code: '942110', title: 'Becas de movilidad Erasmus+ 2026-2027 (línea 2)', deadline: '2026-12-31', status: 'open' },
          { bdns_code: '942111', title: 'Becas de movilidad Erasmus+ 2026-2027 (línea 3)', deadline: null, status: 'unknown' },
        ],
      }),
    };
    await open('/grants/942109');
    expect(document.querySelectorAll('.variant-list a').length).toBe(2);
    expect(await violations()).toEqual([]);
  });

  it('grant detail of a cancelled grant, and a grant that does not exist', async () => {
    api = { grant: grant({ status: 'cancelled', ai_summary: null, extract: null, text_source: 'fields' }) };
    await open('/grants/942109');
    expect(await violations()).toEqual([]);

    api = { grant: 404 };
    await open('/grants/1');
    expect(document.querySelector('main h1')!.textContent).toBe('Convocatoria no encontrada');
    expect(await violations()).toEqual([]);
  });

  it('Mis ayudas with saved grants, deadlines, alerts and new matches', async () => {
    login();
    await open('/mis-ayudas');
    expect(document.querySelectorAll('select').length).toBeGreaterThan(2);
    expect(await violations()).toEqual([]);
  });

  it('Mis ayudas with nothing saved', async () => {
    login();
    api = { favorites: [] };
    await open('/mis-ayudas');
    expect(await violations()).toEqual([]);
  });

  it('home page logged in, with "Convocatorias para ti" and the State-only note', async () => {
    login();
    await open('/');
    expect(document.querySelectorAll('.for-you .grant-card-reason').length).toBe(2);
    expect(document.querySelector('.for-you .alert--info')).not.toBeNull();
    expect(await violations()).toEqual([]);
  });

  it('home page logged in, with an empty profile and with nothing clear', async () => {
    login();
    api = { recommendations: { status: 'empty_profile', national_only: true, recommendations: [] } };
    await open('/');
    expect(document.querySelector('.for-you h3')!.textContent).toBe('Cuéntanos qué te interesa');
    expect(await violations()).toEqual([]);

    api = { recommendations: { status: 'no_clear_results', national_only: false, recommendations: [] } };
    await open('/');
    expect(await violations()).toEqual([]);
  });

  it('Mi perfil, and after saving it', async () => {
    login();
    await open('/mi-perfil');
    expect(document.querySelectorAll('fieldset input[type="checkbox"]').length).toBe(13);
    expect(await violations()).toEqual([]);

    document.querySelector<HTMLFormElement>('.profile-form')!.requestSubmit();
    for (let i = 0; i < 3; i++) await settle();
    expect(document.querySelector('.save-status')!.textContent).toContain('Perfil guardado');
    expect(await violations()).toEqual([]);
  });

  it('login and register, empty and with field errors', async () => {
    for (const path of ['/login', '/registro']) {
      await open(path);
      expect(await violations()).toEqual([]);

      document.querySelector<HTMLFormElement>('main form')!.requestSubmit(); // all fields empty
      await settle();
      expect(document.querySelectorAll('[aria-invalid="true"]').length).toBeGreaterThan(0);
      expect(await violations()).toEqual([]);
    }
  });

  it('the audit does catch problems (control test)', async () => {
    await open('/');
    const bad = document.createElement('div');
    bad.innerHTML = '<input type="text"><img src="x.png">';
    document.querySelector('main')!.append(bad);
    const found = await violations();
    bad.remove();
    expect(found.map((v) => v.split(' ')[0])).toEqual(expect.arrayContaining(['label', 'image-alt']));
  });

  it('page not found', async () => {
    await open('/no-existe');
    expect(document.querySelector('main h1')!.textContent).toBe('Página no encontrada');
    expect(await violations()).toEqual([]);
  });
});
