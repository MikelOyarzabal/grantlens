import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GrantDetail } from '../src/api.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { DISABLED_MESSAGE, UNAVAILABLE_MESSAGE } from '../src/views/assistant.ts';
import { detailView } from '../src/views/detail.ts';
import { aneSession, settle } from './helpers.ts';

const routes: Route[] = [{ path: '/grants/:code', title: 'Convocatoria', view: detailView }];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

function grant(extra: Partial<GrantDetail> = {}): GrantDetail {
  return {
    bdns_code: '936969', title: 'Becas de prácticas', issuing_body: 'Universidad', region: 'Castilla y León',
    beneficiary_types: ['persona_fisica'], budget_eur: 8000, open_date: null, deadline: '2026-12-31', deadline_text: null,
    status: 'open', source_url: 'https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/936969', boe_id: null,
    purpose: null, regulatory_bases: null, regulatory_bases_url: null, application_url: null,
    extract: 'Primero. Beneficiarios: estudiantes.', text_source: 'extract', assistant_enabled: true,
    ai_summary: null, ai_summary_model: null, ai_summary_at: null, updated_at: '2026-11-20T10:00:00Z', variants: [],
    ...extra,
  }; // prettier-ignore
}

const FRAGMENTS = [
  { number: 1, chunk_index: 3, text: 'Cuarto. Cuantía: 2.000 euros cada una.', score: 0.6 },
  { number: 2, chunk_index: 0, text: 'Convocatoria de 4 becas…', score: 0.4 },
];

// A streamed answer: the NDJSON lines, cut in arbitrary places (as the network does).
function streamed(lines: object[], cuts = 7): Response {
  const text = lines.map((l) => JSON.stringify(l) + '\n').join('');
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < text.length; i += cuts) controller.enqueue(encoder.encode(text.slice(i, i + cuts)));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
}

function stubApi(detail: GrantDetail, assistant: () => Response) {
  const calls: { path: string; body?: unknown; headers?: HeadersInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api/, '');
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: init?.headers });
      if (path.startsWith('/grants/')) return new Response(JSON.stringify(detail), { status: 200 });
      if (path === '/favorites') return new Response(JSON.stringify({ favorites: [] }), { status: 200 });
      if (path.startsWith('/assistant/chat')) return assistant();
      return new Response('{}', { status: 500 });
    }),
  );
  return calls;
}

let root: HTMLElement;

async function open(path = '/grants/936969'): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
  await settle();
  await settle();
}

async function ask(question: string): Promise<void> {
  root.querySelector<HTMLInputElement>('#assistant-q')!.value = question;
  root.querySelector<HTMLFormElement>('.assistant-form')!.requestSubmit();
  for (let i = 0; i < 6; i++) await settle();
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML = '<main id="app" tabindex="-1"></main>';
  root = document.querySelector('main')!;
});

afterEach(() => vi.unstubAllGlobals());

describe('assistant panel', () => {
  it('is only offered for grants with an official text', async () => {
    saveSession(aneSession());
    stubApi(grant({ text_source: 'fields' }), () => new Response('{}'));
    await open();
    expect(root.querySelector('.assistant')).toBeNull();

    stubApi(grant({ text_source: 'pdf' }), () => new Response('{}'));
    await open();
    expect(root.querySelector('#assistant-title')!.textContent).toBe('¿Cumplo los requisitos?');
  });

  it('asks to log in first, and comes back to the grant', async () => {
    stubApi(grant(), () => new Response('{}'));
    await open();
    const link = root.querySelector<HTMLAnchorElement>('.assistant a')!;
    expect(link.getAttribute('href')).toBe('/login?next=%2Fgrants%2F936969');
    expect(root.querySelector('#assistant-q')).toBeNull();
  });

  it('shows the answer as it is written, then the fragments and the notice', async () => {
    saveSession(aneSession());
    const calls = stubApi(grant(), () =>
      streamed([
        { type: 'start', fragments: FRAGMENTS, source_url: 'https://x', disclaimer: 'Orientación…', model: 'ollama:qwen3:8b' },
        { type: 'delta', text: 'Cada estudiante ' },
        { type: 'delta', text: 'recibe 2.000 euros [1].' },
        { type: 'done', answer: 'Cada estudiante recibe 2.000 euros [1].' },
      ]),
    );
    await open();
    await ask('¿Cuánto dinero recibe cada estudiante?');

    const call = calls.find((c) => c.path.startsWith('/assistant/chat'))!;
    expect(call.path).toBe('/assistant/chat?stream=true');
    expect(call.body).toEqual({ bdns_code: '936969', question: '¿Cuánto dinero recibe cada estudiante?' });
    expect((call.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);

    const answer = root.querySelector('.assistant-answer')!;
    expect(answer.textContent).toBe('Cada estudiante recibe 2.000 euros [1].');
    expect(answer.getAttribute('aria-live')).toBe('polite');
    expect(answer.getAttribute('aria-busy')).toBe('false'); // written: read it now
    expect(root.querySelector('.assistant-question')!.textContent).toBe('Tu pregunta: «¿Cuánto dinero recibe cada estudiante?»');

    const sources = root.querySelector<HTMLDetailsElement>('.assistant-sources')!;
    expect(sources.hidden).toBe(false);
    expect(sources.open).toBe(false); // folded
    expect(sources.querySelector('summary')!.textContent).toBe('Fragmentos de la convocatoria usados (2)');
    expect([...sources.querySelectorAll('li')].map((li) => [li.getAttribute('value'), li.textContent])).toEqual([
      ['1', 'Cuarto. Cuantía: 2.000 euros cada una.'],
      ['2', 'Convocatoria de 4 becas…'],
    ]);
    const disclaimer = root.querySelector('.assistant-disclaimer')!;
    expect(disclaimer.textContent).toContain('Orientación, no asesoramiento legal.');
    expect(disclaimer.querySelector('a')!.getAttribute('href')).toBe(grant().source_url);
  });

  it('keeps the region busy while the answer is being written', async () => {
    saveSession(aneSession());
    let push: (line: object) => void = () => {};
    let end: () => void = () => {};
    stubApi(grant(), () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          push = (line) => controller.enqueue(encoder.encode(JSON.stringify(line) + '\n'));
          end = () => controller.close();
        },
      });
      return new Response(body, { status: 200 });
    });
    await open();
    await ask('¿Cuánto dinero recibe?');
    push({ type: 'start', fragments: FRAGMENTS, source_url: 'https://x' });
    push({ type: 'delta', text: 'Cada estudiante' });
    for (let i = 0; i < 4; i++) await settle();

    const answer = root.querySelector('.assistant-answer')!;
    expect(answer.textContent).toBe('Cada estudiante');
    expect(answer.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('.assistant-form button')!.getAttribute('aria-disabled')).toBe('true');

    push({ type: 'done', answer: 'Cada estudiante' });
    end();
    for (let i = 0; i < 4; i++) await settle();
    expect(answer.getAttribute('aria-busy')).toBe('false');
    expect(root.querySelector('.assistant-form button')!.hasAttribute('aria-disabled')).toBe(false);
  });

  it('checks the question before asking', async () => {
    saveSession(aneSession());
    const calls = stubApi(grant(), () => new Response('{}'));
    await open();
    await ask('¿Y?');
    expect(calls.some((c) => c.path.startsWith('/assistant'))).toBe(false);
    expect(root.querySelector('#assistant-q')!.getAttribute('aria-invalid')).toBe('true');
  });

  it('says when the assistant is not available, or there were too many questions', async () => {
    saveSession(aneSession());
    stubApi(grant(), () =>
      streamed([{ type: 'start', fragments: FRAGMENTS, source_url: 'https://x' }, { type: 'error', code: 'ASSISTANT_UNAVAILABLE', message: 'down' }]),
    );
    await open();
    await ask('¿Cuánto dinero recibe?');
    const answer = root.querySelector('.assistant-answer')!;
    expect(answer.textContent).toBe(UNAVAILABLE_MESSAGE);
    expect(answer.classList.contains('assistant-answer--error')).toBe(true);
    expect(answer.getAttribute('aria-busy')).toBe('false');

    stubApi(grant(), () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'x' } }), { status: 429 }));
    await open();
    await ask('¿Cuánto dinero recibe?');
    expect(root.querySelector('.assistant-answer')!.textContent).toBe(
      'Has hecho muchas preguntas seguidas. Espera un minuto y vuelve a probar.',
    );
  });

  it.each([
    ['logged in', true],
    ['logged out', false],
  ])('without an LLM on the server, says so before any question (%s)', async (_, logged) => {
    if (logged) saveSession(aneSession());
    const calls = stubApi(grant({ assistant_enabled: false }), () => new Response('{}'));
    await open();
    const section = root.querySelector('.assistant')!;
    expect(section.querySelector('h2')!.textContent).toBe('¿Cumplo los requisitos?');
    expect(section.querySelector('.assistant-disabled')!.textContent).toBe(DISABLED_MESSAGE);
    expect(section.querySelector('form, a')).toBeNull(); // nothing to type, no "Entra para preguntar"
    expect(calls.some((c) => c.path.startsWith('/assistant'))).toBe(false);
    expect(root.querySelector('.ai-summary, .detail-main')).not.toBeNull(); // the rest of the page is there
  });

  it('says the assistant is turned off if the server answers ASSISTANT_DISABLED', async () => {
    // The page was loaded before the server was reconfigured with LLM_PROVIDER=none
    saveSession(aneSession());
    stubApi(grant(), () =>
      new Response(JSON.stringify({ error: { code: 'ASSISTANT_DISABLED', message: 'off' } }), { status: 503 }),
    );
    await open();
    await ask('¿Cuánto dinero recibe?');
    expect(root.querySelector('.assistant-answer')!.textContent).toBe(DISABLED_MESSAGE);
  });
});
