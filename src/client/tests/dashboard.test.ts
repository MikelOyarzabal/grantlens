import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Favorite } from '../src/api.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { dashboardView, daysUntil, todayIso, upcomingDeadlines, whenText } from '../src/views/dashboard.ts';
import { aneSession, settle } from './helpers.ts';

const routes: Route[] = [{ path: '/mis-ayudas', title: 'Mis ayudas', view: dashboardView, auth: true }];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

// A date `days` from today, as the API sends it.
function inDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return todayIso(d);
}

function fav(id: string, extra: Partial<Favorite> = {}): Favorite {
  return {
    id: `${id}0000000-1111-4111-8111-111111111111`.slice(0, 36),
    grant_id: `9400${id}`,
    title_snapshot: `Convocatoria ${id}`,
    deadline_snapshot: null,
    status: 'interested',
    notes: null,
    saved_at: '2026-11-20T10:00:00Z',
    ...extra,
  };
}

interface Api {
  favorites: Favorite[];
  fail?: 'list' | 'patch' | 'delete';
}

function stubApi(api: Api) {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const down = () => json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = url.replace(/^\/api/, '');
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === '/alerts' && method === 'GET') return json(200, { alerts: [] });
      if (path.startsWith('/alerts/matches') && method === 'GET') return json(200, { matches: [] });
      if (path === '/favorites' && method === 'GET') {
        return api.fail === 'list' ? down() : json(200, { favorites: api.favorites });
      }
      const id = path.split('/')[2];
      if (method === 'PATCH') {
        if (api.fail === 'patch') return down();
        const f = api.favorites.find((x) => x.id === id)!;
        Object.assign(f, body);
        return json(200, f);
      }
      if (method === 'DELETE') {
        if (api.fail === 'delete') return down();
        api.favorites = api.favorites.filter((x) => x.id !== id);
        return json(204);
      }
      if (path === '/favorites' && method === 'POST') {
        const restored = { ...fav('9'), ...body, id: 'aaaaaaaa-1111-4111-8111-111111111111' } as Favorite;
        api.favorites.push(restored);
        return json(201, restored);
      }
      return json(500, { error: { code: 'INTERNAL_ERROR', message: '?' } });
    }),
  );
  return calls;
}

let root: HTMLElement;

async function open(path = '/mis-ayudas'): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
  await settle();
  await settle();
}

const titles = (selector: string) =>
  [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.closest('[hidden]')).map((el) => el.textContent);

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML = '<main id="app" tabindex="-1"></main>';
  root = document.querySelector('main')!;
  saveSession(aneSession());
});

afterEach(() => vi.unstubAllGlobals());

describe('deadline helpers', () => {
  it('counts whole days without time zone shifts', () => {
    expect(daysUntil('2026-12-01', '2026-11-21')).toBe(10);
    expect(daysUntil('2026-11-20', '2026-11-21')).toBe(-1);
    expect(daysUntil('2027-03-29', '2027-03-27')).toBe(2); // across a summer time change
    expect(whenText(0)).toBe('Termina hoy');
    expect(whenText(1)).toBe('Termina mañana');
    expect(whenText(12)).toBe('Termina en 12 días');
  });

  it('keeps the next 30 days, closest first, without applied or discarded ones', () => {
    const today = '2026-11-21';
    const list = [
      fav('1', { deadline_snapshot: '2026-12-21' }), // day 30: in
      fav('2', { deadline_snapshot: '2026-12-22' }), // day 31: out
      fav('3', { deadline_snapshot: '2026-11-21' }), // today: in
      fav('4', { deadline_snapshot: '2026-11-20' }), // passed: out
      fav('5', { deadline_snapshot: '2026-11-25', status: 'applied' }),
      fav('6', { deadline_snapshot: '2026-11-25', status: 'discarded' }),
      fav('7'), // no date
    ];
    expect(upcomingDeadlines(list, today).map((f) => f.title_snapshot)).toEqual(['Convocatoria 3', 'Convocatoria 1']);
  });
});

describe('Mis ayudas', () => {
  it('shows the empty state with a link to the search', async () => {
    stubApi({ favorites: [] });
    await open();
    expect(root.querySelector('.state-title')!.textContent).toBe('Aún no has guardado ninguna convocatoria');
    expect(root.querySelector<HTMLAnchorElement>('.state a')!.getAttribute('href')).toBe('/');
  });

  it('lists the saved grants from their copy, with links and upcoming deadlines', async () => {
    stubApi({
      favorites: [
        fav('1', { deadline_snapshot: inDays(3) }),
        fav('2', { deadline_snapshot: inDays(20), notes: 'Pedir certificado' }),
        fav('3'),
      ],
    });
    await open();

    expect(titles('.favorite-title a')).toEqual(['Convocatoria 1', 'Convocatoria 2', 'Convocatoria 3']);
    expect(root.querySelector('.favorite-title a')!.getAttribute('href')).toBe('/grants/94001');
    expect(root.querySelectorAll<HTMLTextAreaElement>('textarea')[1].value).toBe('Pedir certificado');

    const upcoming = [...root.querySelectorAll('.deadline-item')];
    expect(upcoming.map((li) => li.querySelector('a')!.textContent)).toEqual(['Convocatoria 1', 'Convocatoria 2']);
    // Fewer than 7 days: marked with text, not only colour.
    expect(upcoming[0].classList.contains('deadline-item--soon')).toBe(true);
    expect(upcoming[0].textContent).toContain('Menos de 7 días');
    expect(upcoming[1].textContent).not.toContain('Menos de 7 días');
    expect(upcoming[0].querySelector('time')!.getAttribute('datetime')).toBe(inDays(3));
  });

  it('saves a new status with PATCH and updates the upcoming deadlines', async () => {
    const calls = stubApi({ favorites: [fav('1', { deadline_snapshot: inDays(5) })] });
    await open();
    const select = root.querySelector<HTMLSelectElement>('[data-status]')!;
    select.value = 'applied';
    select.dispatchEvent(new Event('change'));
    await settle();

    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: `/favorites/${fav('1').id}`, body: { status: 'applied' } });
    expect(root.querySelector('[data-announcer]')!.textContent).toBe('Estado cambiado a «Solicitada».');
    expect(root.querySelectorAll('.deadline-item')).toHaveLength(0); // applied: no longer upcoming
    expect(root.querySelector('[data-filter]')!.textContent).toContain('Solicitada (1)');
  });

  it('puts the status back if the PATCH fails', async () => {
    stubApi({ favorites: [fav('1')], fail: 'patch' });
    await open();
    const select = root.querySelector<HTMLSelectElement>('[data-status]')!;
    select.value = 'discarded';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(select.value).toBe('interested');
    expect(root.querySelector('[data-feedback]')!.textContent).toMatch(/^No se ha guardado el estado/);
  });

  it('saves the notes (empty notes as null)', async () => {
    const calls = stubApi({ favorites: [fav('1', { notes: 'antes' })] });
    await open();
    const textarea = root.querySelector('textarea')!;
    textarea.value = '  Llamar el lunes  ';
    textarea.dispatchEvent(new Event('input'));
    expect(root.querySelector('[data-feedback]')!.textContent).toBe('Cambios sin guardar.');
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(calls.at(-1)!.body).toEqual({ notes: 'Llamar el lunes' });
    expect(root.querySelector('[data-feedback]')!.textContent).toBe('Notas guardadas.');

    textarea.value = '   ';
    root.querySelector('form')!.requestSubmit();
    await settle();
    expect(calls.at(-1)!.body).toEqual({ notes: null });
  });

  it('filters by status, keeps it in the URL and says how many', async () => {
    stubApi({ favorites: [fav('1'), fav('2', { status: 'applying' }), fav('3', { status: 'applying' })] });
    await open();
    const filter = root.querySelector<HTMLSelectElement>('[data-filter]')!;
    expect([...filter.options].map((o) => o.textContent)).toEqual([
      'Todas (3)',
      'Interesada (1)',
      'Solicitando (2)',
      'Solicitada (0)',
      'Descartada (0)',
    ]);

    filter.value = 'applying';
    filter.dispatchEvent(new Event('change'));
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 2', 'Convocatoria 3']);
    expect(location.search).toBe('?estado=applying');
    expect(root.querySelector('[data-announcer]')!.textContent).toBe('2 convocatorias con el estado «Solicitando».');

    filter.value = 'discarded';
    filter.dispatchEvent(new Event('change'));
    expect(titles('.favorite-title a')).toEqual([]);
    expect(root.querySelector('[data-list-empty]')!.textContent).toContain('«Descartada»');
  });

  it('opens with the filter of the URL and ignores an unknown one', async () => {
    stubApi({ favorites: [fav('1'), fav('2', { status: 'applied' })] });
    await open('/mis-ayudas?estado=applied');
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 2']);

    await open('/mis-ayudas?estado=nada');
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 1', 'Convocatoria 2']);
  });

  it('removes a grant, focuses "Deshacer" and can bring it back', async () => {
    const calls = stubApi({ favorites: [fav('1', { notes: 'nota', status: 'applying' }), fav('2')] });
    await open();
    root.querySelector<HTMLButtonElement>('[data-remove]')!.click();
    await settle();

    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: `/favorites/${fav('1').id}` });
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 2']);
    const undo = root.querySelector<HTMLButtonElement>('[data-undo]')!;
    expect(document.activeElement).toBe(undo);
    // The notice describes the button, so it is read with it.
    expect(document.getElementById(undo.getAttribute('aria-describedby')!)!.textContent).toContain('Convocatoria 1');

    undo.click();
    await settle();
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/favorites',
      body: { grant_id: '94001', title_snapshot: 'Convocatoria 1', status: 'applying', notes: 'nota' },
    });
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 1', 'Convocatoria 2']);
    expect(document.activeElement!.textContent).toBe('Convocatoria 1');
  });

  it('shows the empty state once the last grant is removed', async () => {
    stubApi({ favorites: [fav('1')] });
    await open();
    root.querySelector<HTMLButtonElement>('[data-remove]')!.click();
    await settle();
    expect(root.querySelector('[data-list-empty] .state-title')!.textContent).toBe(
      'Aún no has guardado ninguna convocatoria',
    );
  });

  it('shows an error with "Reintentar" if the list cannot be loaded', async () => {
    const api: Api = { favorites: [fav('1')], fail: 'list' };
    stubApi(api);
    await open();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('No se han podido cargar');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('El servicio no está disponible ahora mismo');
    api.fail = undefined;
    root.querySelector<HTMLButtonElement>('[data-retry]')!.click();
    await settle();
    expect(titles('.favorite-title a')).toEqual(['Convocatoria 1']);
  });
});
