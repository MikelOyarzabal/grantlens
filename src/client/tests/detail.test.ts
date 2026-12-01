import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Favorite, GrantDetail } from '../src/api.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import {
  detailView,
  formatBudget,
  LONG_EXTRACT,
  rememberSearch,
  STATUS_CLEAR_MS,
  statusMessenger,
} from '../src/views/detail.ts';
import { aneSession, settle } from './helpers.ts';

const routes: Route[] = [{ path: '/grants/:code', title: 'Convocatoria', view: detailView }];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

function grant(extra: Partial<GrantDetail> = {}): GrantDetail {
  return {
    bdns_code: '942109',
    title: 'Becas de movilidad Erasmus+ 2026-2027',
    issuing_body: 'Universidad del País Vasco',
    region: 'País Vasco',
    beneficiary_types: ['persona_fisica', 'sin_especificar'],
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
    extract: 'Primer apartado.\nSegundo apartado.',
    text_source: 'extract',
    assistant_enabled: true,
    ai_summary: null,
    ai_summary_model: null,
    ai_summary_at: null,
    updated_at: '2026-11-20T10:00:00Z',
    variants: [],
    ...extra,
  };
}

const FAVORITE: Favorite = {
  id: 'f1f1f1f1-1111-4111-8111-111111111111',
  grant_id: '942109',
  title_snapshot: 'x',
  deadline_snapshot: null,
  status: 'interested',
  notes: null,
  saved_at: '2026-11-21T10:00:00Z',
};

interface Api {
  grant?: GrantDetail | 404 | 503 | 'network';
  favorites?: Favorite[];
  failSave?: boolean; // POST /favorites answers 503
}

// Fake API for the detail page; records every call as "METHOD path".
function stubApi(api: Api) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = url.replace(/^\/api/, '');
      calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path.startsWith('/grants/')) {
        if (api.grant === 503) {
          return json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'search-service is not available' } });
        }
        if (api.grant === 'network') throw new TypeError('Failed to fetch');
        return api.grant === 404 || !api.grant
          ? json(404, { error: { code: 'NOT_FOUND', message: 'No grant' } })
          : json(200, api.grant);
      }
      if (path === '/favorites' && method === 'GET') return json(200, { favorites: api.favorites ?? [] });
      if (path === '/favorites' && method === 'POST') {
        if (api.failSave) return json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
        const saved = { ...FAVORITE, id: 'new-id' };
        api.favorites = [saved];
        return json(201, saved);
      }
      if (path.startsWith('/favorites/') && method === 'DELETE') {
        api.favorites = [];
        return json(204);
      }
      return json(500, { error: { code: 'INTERNAL_ERROR', message: '?' } });
    }),
  );
  return calls;
}

let root: HTMLElement;

async function open(path: string): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
  await settle();
  await settle();
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '<main id="app" tabindex="-1"></main>';
  root = document.querySelector('main')!;
});

afterEach(() => vi.unstubAllGlobals());

describe('grant detail', () => {
  it('shows the title, status and key facts', async () => {
    stubApi({ grant: grant() });
    await open('/grants/942109');

    expect(root.querySelector('h1')!.textContent).toBe('Becas de movilidad Erasmus+ 2026-2027');
    expect(document.title).toBe('Becas de movilidad Erasmus+ 2026-2027 · GrantLens');
    expect(root.querySelector('.chip')!.textContent).toBe('Abierta');
    const facts = Object.fromEntries(
      [...root.querySelectorAll('.fact')].map((f) => [f.querySelector('dt')!.textContent, f.querySelector('dd')!.textContent]),
    );
    expect(facts).toEqual({
      'Plazo de solicitud': '31 dic 2026',
      'Inicio del plazo': '1 nov 2026',
      'Presupuesto total': formatBudget(600000),
      Ámbito: 'País Vasco',
      'Quién puede solicitarla': 'Personas (particulares, estudiantes…), Sin especificar',
    });
    expect(root.querySelector('time')!.getAttribute('datetime')).toBe('2026-12-31');
    expect(formatBudget(600000)).toMatch(/^600\.000\s€$/);
  });

  it('groups the thousands of 4-digit budgets too', () => {
    // Without useGrouping 'always', es-ES writes "5000 €".
    expect(formatBudget(5000)).toMatch(/^5\.000\s€$/);
    expect(formatBudget(530)).toMatch(/^530\s€$/);
    expect(formatBudget(null)).toBe('No especificado');
  });

  it('shows the deadline as text when the BDNS gives no date', async () => {
    stubApi({ grant: grant({ deadline: null, status: 'unknown', deadline_text: 'Quince días hábiles desde la publicación' }) });
    await open('/grants/942109');

    expect(root.querySelector('.fact dd')!.textContent).toBe('Quince días hábiles desde la publicación');
    expect(root.querySelector('.chip')!.textContent).toBe('Plazo sin fecha');
  });

  it('links to the official page and to the electronic office, as external links', async () => {
    stubApi({ grant: grant() });
    await open('/grants/942109');

    const links = [...root.querySelectorAll<HTMLAnchorElement>('.detail-actions a')];
    expect(links.map((a) => a.textContent)).toEqual([
      'Guardar (tienes que entrar en tu cuenta)',
      'Ver convocatoria oficial (sitio externo)',
      'Solicitar en la sede electrónica (sitio externo)',
    ]);
    expect(links[1].href).toBe(grant().source_url);
    expect(links[1].target).toBe(''); // same tab
    expect(links[1].rel).toBe('noopener noreferrer');
  });

  it('warns that a cancelled grant is cancelled and hides the application link', async () => {
    stubApi({ grant: grant({ status: 'cancelled' }) });
    await open('/grants/942109');

    const warning = root.querySelector('.alert--page')!;
    expect(warning.textContent).toContain('Esta convocatoria ha sido anulada');
    expect(warning.getAttribute('role')).toBeNull(); // on the page from the start, not an alert
    expect(warning.previousElementSibling?.tagName === 'H1' || warning.parentElement!.querySelector('h1')).toBeTruthy();
    expect(root.textContent).not.toContain('Solicitar en la sede electrónica');
  });

  it('hides the AI summary until there is one, and labels it when there is', async () => {
    stubApi({ grant: grant() });
    await open('/grants/942109');
    expect(root.querySelector('.ai-summary')).toBeNull();

    stubApi({
      grant: grant({
        ai_summary:
          '- Qué es: Becas de movilidad.\n- Para quién: Estudiantes de grado.\n- Cuánto: 300 € al mes.\n- Plazo: Hasta el 15/12/2026.\n- Requisitos clave: <b>B2</b> de idioma.',
        ai_summary_model: 'ollama:qwen3:8b',
        ai_summary_at: '2026-11-22T17:54:44Z',
      }),
    });
    await open('/grants/942109');
    const section = root.querySelector('.ai-summary')!;
    expect(section.getAttribute('aria-labelledby')).toBe('ai-summary-title');
    expect(section.querySelector('h2')!.textContent).toBe('Resumen');
    expect(section.querySelector('.ai-badge')!.textContent).toBe('Resumen generado por IA');
    const rows = [...section.querySelectorAll('.ai-summary-row')].map((r) => [
      r.querySelector('dt')!.textContent,
      r.querySelector('dd')!.textContent,
    ]);
    expect(rows).toEqual([
      ['Qué es', 'Becas de movilidad.'],
      ['Para quién', 'Estudiantes de grado.'],
      ['Cuánto', '300 € al mes.'],
      ['Plazo', 'Hasta el 15/12/2026.'],
      ['Requisitos clave', '<b>B2</b> de idioma.'], // text, never HTML
    ]);
    expect(section.querySelector('b')).toBeNull();
    const note = section.querySelector('.ai-note')!;
    expect(note.textContent).toContain('con el modelo qwen3:8b el 22 nov 2026');
    expect(note.textContent).toContain('comprueba siempre los datos en la convocatoria oficial');
    // Before the official purpose and extract.
    const finalidad = [...root.querySelectorAll('h2')].find((h) => h.textContent === 'Finalidad')!;
    expect(section.compareDocumentPosition(finalidad) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows a summary in another shape as plain text', async () => {
    stubApi({ grant: grant({ ai_summary: 'Un resumen sin viñetas.', ai_summary_model: null, ai_summary_at: null }) });
    await open('/grants/942109');
    expect(root.querySelector('.ai-summary-list')).toBeNull();
    expect(root.querySelector('.ai-summary-text')!.textContent).toBe('Un resumen sin viñetas.');
    expect(root.querySelector('.ai-note')!.textContent).toMatch(/^Generado automáticamente a partir del texto oficial\. /);
  });

  it('folds a long extract into <details>', async () => {
    stubApi({ grant: grant({ extract: 'palabra '.repeat(LONG_EXTRACT / 4) }) });
    await open('/grants/942109');

    const details = root.querySelector('details.extract')!;
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.querySelector('summary')!.textContent).toContain('Leer el extracto completo');

    stubApi({ grant: grant() });
    await open('/grants/942109');
    expect(root.querySelector('details.extract')).toBeNull(); // a short one is shown as it is
  });

  it('shows "Convocatoria no encontrada" for an unknown code', async () => {
    stubApi({ grant: 404 });
    await open('/grants/1');

    expect(root.querySelector('h1')!.textContent).toBe('Convocatoria no encontrada');
    expect(root.querySelector<HTMLAnchorElement>('.state-actions a')!.getAttribute('href')).toBe('/');
  });

  it('does not call the API for a code that is not a number', async () => {
    const calls = stubApi({ grant: grant() });
    await open('/grants/abc');
    expect(root.querySelector('h1')!.textContent).toBe('Convocatoria no encontrada');
    expect(calls.filter((c) => c.path.startsWith('/grants/'))).toEqual([]);
  });

  it('says the service is unavailable, not "not found", while search-service is restarting', async () => {
    const api: Api = { grant: 503 };
    const calls = stubApi(api);
    await open('/grants/942109');

    expect(root.querySelector('h1')!.textContent).toBe('No se ha podido cargar la convocatoria');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('El servicio no está disponible ahora mismo');
    expect(document.title).toBe('No se ha podido cargar la convocatoria · GrantLens');
    expect(root.textContent).not.toContain('no encontrada');

    // Once it is back, "Reintentar" loads the grant, and the focus goes to its title.
    api.grant = grant();
    root.querySelector<HTMLButtonElement>('[data-retry]')!.click();
    await settle();
    await settle();
    expect(root.querySelector('h1')!.textContent).toBe('Becas de movilidad Erasmus+ 2026-2027');
    expect(document.activeElement).toBe(root.querySelector('h1'));
    expect(calls.filter((c) => c.path === '/grants/942109')).toHaveLength(2);
  });

  it('says the service is unavailable on a network error too', async () => {
    stubApi({ grant: 'network' });
    await open('/grants/942109');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('El servicio no está disponible ahora mismo');
    expect(root.querySelector('[data-retry]')).not.toBeNull();
  });

  it('goes back to the last search', async () => {
    stubApi({ grant: grant() });
    rememberSearch('/?q=becas&region=Pa%C3%ADs+Vasco');
    await open('/grants/942109');

    const back = root.querySelector<HTMLAnchorElement>('.back-link')!;
    expect(back.textContent).toBe('Volver a los resultados');
    expect(back.getAttribute('href')).toBe('/?q=becas&region=Pa%C3%ADs+Vasco');
  });

  it('moves the focus to the title once the grant is loaded', async () => {
    stubApi({ grant: grant() });
    root.focus();
    await open('/grants/942109');
    expect(document.activeElement).toBe(root.querySelector('h1'));
  });
});

describe('save button', () => {
  it('sends to the login page, and back, without a session', async () => {
    stubApi({ grant: grant() });
    await open('/grants/942109');

    const link = root.querySelector<HTMLAnchorElement>('.save-slot a')!;
    expect(link.getAttribute('href')).toBe('/login?next=%2Fgrants%2F942109');
  });

  it('saves the grant with its title and deadline, and then removes it', async () => {
    saveSession(aneSession());
    const calls = stubApi({ grant: grant(), favorites: [] });
    await open('/grants/942109');

    const button = root.querySelector<HTMLButtonElement>('.save-button')!;
    expect(button.textContent).toBe('Guardar en Mis ayudas');
    expect(button.hasAttribute('aria-pressed')).toBe(false); // the text says the state

    button.click();
    await settle();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      grant_id: '942109',
      title_snapshot: 'Becas de movilidad Erasmus+ 2026-2027',
      deadline_snapshot: '2026-12-31',
    });
    expect(button.textContent).toBe('Guardada, pulsa para quitarla de Mis ayudas');
    expect(root.querySelector('.save-status')!.textContent).toBe('Guardada en Mis ayudas.');
    expect(document.activeElement === button || !button.hasAttribute('aria-disabled')).toBe(true);

    button.click();
    await settle();
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/favorites/new-id')).toBe(true);
    expect(button.textContent).toBe('Guardar en Mis ayudas');
    expect(root.querySelector('.save-status')!.textContent).toBe('Quitada de Mis ayudas.');
  });

  it('says the same error twice in a row with a different text, so VoiceOver reads it again', async () => {
    saveSession(aneSession());
    stubApi({ grant: grant(), favorites: [], failSave: true });
    await open('/grants/942109');
    const button = root.querySelector<HTMLButtonElement>('.save-button')!;
    const status = root.querySelector<HTMLElement>('.save-status')!;

    button.click();
    await settle();
    const first = status.textContent;
    button.click();
    await settle();

    expect(first).toBe('El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.');
    expect(status.textContent).toBe(`${first}\u00A0`); // the same words, plus a no-break space
    expect(button.textContent).toBe('Guardar en Mis ayudas');
  });

  it('shows "Guardada" when the grant was already saved', async () => {
    saveSession(aneSession());
    stubApi({ grant: grant(), favorites: [FAVORITE] });
    await open('/grants/942109');

    const button = root.querySelector<HTMLButtonElement>('.save-button')!;
    expect(button.classList.contains('save-button--saved')).toBe(true);
    expect(button.textContent).toContain('Guardada');
  });
});

describe('status messages', () => {
  it('are cleared after a moment, and a message after that is not treated as a repeat', () => {
    vi.useFakeTimers();
    try {
      const status = document.createElement('span');
      const say = statusMessenger(status);

      say('Guardada en Mis ayudas.');
      expect(status.textContent).toBe('Guardada en Mis ayudas.');
      say('Guardada en Mis ayudas.');
      expect(status.textContent).toBe('Guardada en Mis ayudas.\u00A0');
      say('Guardada en Mis ayudas.');
      expect(status.textContent).toBe('Guardada en Mis ayudas.'); // alternates

      vi.advanceTimersByTime(STATUS_CLEAR_MS);
      expect(status.textContent).toBe('');
      say('Guardada en Mis ayudas.');
      expect(status.textContent).toBe('Guardada en Mis ayudas.');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('other grants of the same call (task 4.6)', () => {
  it('links to each of them, with its status and deadline', async () => {
    stubApi({
      grant: grant({
        variants: [
          { bdns_code: '944322', title: 'EIBT, régimen agrícola', deadline: null, status: 'unknown' },
          { bdns_code: '944325', title: 'EIBT, régimen general', deadline: '2026-12-20', status: 'open' },
        ],
      }),
    });
    await open('/grants/942109');
    const section = root.querySelector('section[aria-labelledby="variants-title"]')!;
    expect(section.querySelector('h2')!.textContent).toBe('Más de la misma convocatoria');
    expect(section.textContent).toContain('2 veces más');
    const links = [...section.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent]);
    expect(links).toEqual([
      ['/grants/944322', 'EIBT, régimen agrícola'],
      ['/grants/944325', 'EIBT, régimen general'],
    ]);
    expect(section.textContent).toContain('Plazo: 20 dic 2026');
  });

  it('has no section when the grant has no others', async () => {
    stubApi({ grant: grant() });
    await open('/grants/942109');
    expect(root.querySelector('#variants-title')).toBeNull();
  });
});
