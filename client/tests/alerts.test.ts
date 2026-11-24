import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert, AlertMatch } from '../src/api.ts';
import { refreshAlertBadge, showAlertBadge } from '../src/alert-badge.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { filtersText } from '../src/views/alerts.ts';
import { dashboardView } from '../src/views/dashboard.ts';
import { searchView } from '../src/views/search.ts';
import { aneSession, settle } from './helpers.ts';

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: searchView },
  { path: '/mis-ayudas', title: 'Mis ayudas', view: dashboardView, auth: true },
];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

function alert(id: string, extra: Partial<Alert> = {}): Alert {
  return {
    id: `${id}aaaaaaa-1111-4111-8111-111111111111`.slice(0, 36),
    query_text: `alerta ${id}`,
    filters: {},
    frequency: 'weekly',
    last_sent_at: null,
    last_checked_at: null,
    created_at: '2026-11-20T10:00:00Z',
    ...extra,
  };
}

function match(id: string, extra: Partial<AlertMatch> = {}): AlertMatch {
  return {
    id: `${id}bbbbbbb-1111-4111-8111-111111111111`.slice(0, 36),
    alert_id: alert('1').id,
    query_text: 'alerta 1',
    grant_id: `9400${id}`,
    title_snapshot: `Convocatoria nueva ${id}`,
    deadline_snapshot: '2026-12-31',
    matched_at: '2026-11-23T10:00:00Z',
    seen_at: null,
    ...extra,
  };
}

interface Api {
  alerts: Alert[];
  matches: AlertMatch[];
  check?: { checked: number; new_matches: number } | 'busy' | 'down';
}

function stubApi(api: Api) {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = url.replace(/^\/api/, '');
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      const unseen = () => api.matches.filter((m) => !m.seen_at);
      if (path.startsWith('/grants/search')) return json(200, { query: 'x', results: [] });
      if (path === '/favorites') return json(200, { favorites: [] });
      if (path === '/alerts/matches/count') return json(200, { unseen: unseen().length });
      if (path.startsWith('/alerts/matches?')) return json(200, { matches: unseen() });
      if (path === '/alerts/matches/seen' && method === 'POST') {
        const updated = unseen().length;
        api.matches.forEach((m) => (m.seen_at = '2026-11-23T11:00:00Z'));
        return json(200, { updated });
      }
      if (path.startsWith('/alerts/matches/') && method === 'PATCH') {
        const m = api.matches.find((x) => path.endsWith(x.id))!;
        m.seen_at = '2026-11-23T11:00:00Z';
        return json(200, m);
      }
      if (path === '/alerts/check') {
        if (api.check === 'busy') return json(409, { error: { code: 'CHECK_IN_PROGRESS', message: 'busy' } });
        if (api.check === 'down') return json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
        api.matches.push(match('9'));
        return json(200, api.check ?? { checked: 1, new_matches: 1 });
      }
      if (path === '/alerts' && method === 'GET') return json(200, { alerts: api.alerts });
      if (path === '/alerts' && method === 'POST') {
        const created = alert('7', { query_text: body!.query_text as string, filters: body!.filters as Alert['filters'] });
        api.alerts.push(created);
        return json(201, created);
      }
      const id = path.split('/')[2];
      if (method === 'PATCH') {
        const a = api.alerts.find((x) => x.id === id)!;
        Object.assign(a, body);
        return json(200, a);
      }
      if (method === 'DELETE') {
        api.alerts = api.alerts.filter((x) => x.id !== id);
        api.matches = api.matches.filter((m) => m.alert_id !== id);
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

const announced = () => root.querySelector('[data-announcer]')!.textContent;

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML =
    '<nav class="main-nav"><a href="/">Buscar</a><a href="/mis-ayudas">Mis ayudas</a></nav><main id="app" tabindex="-1"></main>';
  root = document.querySelector('main')!;
});

afterEach(() => vi.unstubAllGlobals());

describe('alert from a search', () => {
  it('without a session, sends to the login page and back to the search', async () => {
    stubApi({ alerts: [], matches: [] });
    await open('/?q=becas+erasmus&region=Pa%C3%ADs+Vasco');
    const link = root.querySelector<HTMLAnchorElement>('.alert-offer a')!;
    expect(link.textContent).toContain('Avisarme de convocatorias nuevas como estas');
    expect(new URL(link.href).searchParams.get('next')).toBe('/?q=becas+erasmus&region=Pa%C3%ADs+Vasco');
  });

  it('saves the query and its region and beneficiary filters as a weekly alert', async () => {
    saveSession(aneSession());
    const calls = stubApi({ alerts: [], matches: [] });
    await open('/?q=becas+erasmus&region=Pa%C3%ADs+Vasco&beneficiary=persona_fisica&include_closed=true');
    root.querySelector<HTMLButtonElement>('[data-create-alert]')!.click();
    await settle();
    await settle();

    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      query_text: 'becas erasmus',
      filters: { region: 'País Vasco', beneficiary: 'persona_fisica' }, // include_closed is not kept
      frequency: 'weekly',
    });
    const status = root.querySelector('[data-alert-status]')!.textContent;
    expect(status).toContain('Alerta creada');
    // The button became a link to Mis ayudas, with the focus on it.
    expect(document.activeElement!.textContent).toBe('Ver mis alertas');
    expect(document.activeElement!.getAttribute('href')).toBe('/mis-ayudas');
  });

  it('does not create the same alert twice', async () => {
    saveSession(aneSession());
    const calls = stubApi({ alerts: [alert('1', { query_text: 'Becas Erasmus', filters: {} })], matches: [] });
    await open('/?q=becas+erasmus');
    root.querySelector<HTMLButtonElement>('[data-create-alert]')!.click();
    await settle();
    await settle();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(root.querySelector('[data-alert-status]')!.textContent).toBe('Ya tenías una alerta para esta búsqueda.');
  });
});

describe('alerts in Mis ayudas', () => {
  beforeEach(() => saveSession(aneSession()));

  it('lists the new grants with a link to each one', async () => {
    stubApi({ alerts: [alert('1')], matches: [match('1'), match('2', { deadline_snapshot: null })] });
    await open('/mis-ayudas');
    const items = [...root.querySelectorAll('.news-item')];
    expect(items.map((li) => li.querySelector('a')!.textContent)).toEqual(['Convocatoria nueva 1', 'Convocatoria nueva 2']);
    expect(items[0].querySelector('a')!.getAttribute('href')).toBe('/grants/94001');
    expect(items[0].textContent).toContain('Por tu alerta «alerta 1»');
    expect(items[1].textContent).toContain('Plazo: sin fecha');
    // "Marcar como vista" says which grant it is about.
    const button = items[0].querySelector('[data-seen]')!;
    expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toBe('Convocatoria nueva 1');
  });

  it('marks one as seen, moves the focus to the next one and updates the counter', async () => {
    const calls = stubApi({ alerts: [alert('1')], matches: [match('1'), match('2')] });
    await open('/mis-ayudas');
    root.querySelector<HTMLButtonElement>('[data-seen]')!.click();
    await settle();
    await settle();

    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ path: `/alerts/matches/${match('1').id}`, body: { seen: true } });
    expect(root.querySelectorAll('.news-item')).toHaveLength(1);
    expect(document.activeElement).toBe(root.querySelector('.news-item [data-seen]'));
    expect(announced()).toBe('Marcada como vista. Queda 1 novedad.');
    expect(document.querySelector('.nav-badge')!.textContent).toBe('1, 1 novedad');

    root.querySelector<HTMLButtonElement>('[data-seen]')!.click();
    await settle();
    await settle();
    expect(root.querySelector('[data-news-empty]')!.textContent).toContain('No hay novedades');
    expect(document.activeElement).toBe(root.querySelector('#news-title'));
    expect(document.querySelector('.nav-badge')).toBeNull();
  });

  it('marks all the news as seen at once', async () => {
    const calls = stubApi({ alerts: [alert('1')], matches: [match('1'), match('2'), match('3')] });
    await open('/mis-ayudas');
    showAlertBadge(3);
    const button = root.querySelector<HTMLButtonElement>('[data-seen-all]')!;
    expect(button.textContent).toBe('Marcar todas como vistas');
    button.click();
    await settle();
    await settle();

    expect(calls.filter((c) => c.method === 'POST' && c.path === '/alerts/matches/seen')).toHaveLength(1);
    expect(root.querySelector('.news-item')).toBeNull();
    expect(root.querySelector('[data-seen-all]')).toBeNull();
    expect(root.querySelector('[data-news-empty]')!.textContent).toContain('No hay novedades');
    expect(document.activeElement).toBe(root.querySelector('#news-title'));
    expect(announced()).toBe('3 novedades marcadas como vistas.');
    expect(document.querySelector('.nav-badge')).toBeNull();
  });

  it('offers "Marcar todas" only with more than one, and keeps the list if it fails', async () => {
    stubApi({ alerts: [alert('1')], matches: [match('1')] });
    await open('/mis-ayudas');
    expect(root.querySelector('[data-seen-all]')).toBeNull();

    vi.unstubAllGlobals();
    stubApi({ alerts: [alert('1')], matches: [match('1'), match('2')] });
    await open('/mis-ayudas');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } }), { status: 503 })));
    root.querySelector<HTMLButtonElement>('[data-seen-all]')!.click();
    await settle();
    expect(root.querySelectorAll('.news-item')).toHaveLength(2);
    expect(announced()).toContain('No se han podido marcar como vistas');
  });

  it('explains how to create an alert when there is none', async () => {
    stubApi({ alerts: [], matches: [] });
    await open('/mis-ayudas');
    expect(root.querySelector('[data-news-empty]')!.textContent).toContain('Todavía no tienes alertas');
    expect(root.querySelector('[data-check]')).toBeNull();
  });

  it('shows each alert with its filters, and changes its frequency', async () => {
    const calls = stubApi({ alerts: [alert('1', { filters: { region: 'País Vasco' }, last_checked_at: '2026-11-22T09:00:00Z' })], matches: [] });
    await open('/mis-ayudas');
    const card = root.querySelector('.alert-card')!;
    expect(card.textContent).toContain('«alerta 1»');
    expect(card.textContent).toContain('País Vasco · Comprobada el 22 nov 2026');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/?q=alerta+1&region=Pa%C3%ADs+Vasco');

    const select = card.querySelector<HTMLSelectElement>('[data-frequency]')!;
    expect(select.value).toBe('weekly');
    select.value = 'daily';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', body: { frequency: 'daily' } });
    expect(announced()).toBe('Alerta «alerta 1»: se comprobará cada día.');
  });

  it('removes an alert and its news', async () => {
    stubApi({ alerts: [alert('1')], matches: [match('1')] });
    await open('/mis-ayudas');
    root.querySelector<HTMLButtonElement>('[data-remove-alert]')!.click();
    await settle();
    await settle();
    await settle();
    expect(root.querySelector('.alert-card')).toBeNull();
    expect(root.querySelector('.news-item')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('#alerts-title'));
    expect(announced()).toBe('Alerta «alerta 1» quitada, con sus novedades.');
    await settle();
    expect(document.querySelector('.nav-badge')).toBeNull(); // its news went with it
  });

  it('"Comprobar ahora" shows the new grants at once', async () => {
    stubApi({ alerts: [alert('1')], matches: [] });
    await open('/mis-ayudas');
    root.querySelector<HTMLButtonElement>('[data-check]')!.click();
    await settle();
    await settle();
    await settle();
    expect(announced()).toBe('Comprobada 1 alerta: 1 convocatoria nueva.');
    expect([...root.querySelectorAll('.news-item a')].map((a) => a.textContent)).toEqual(['Convocatoria nueva 9']);
    expect(document.activeElement).toBe(root.querySelector('[data-check]'));
    await settle();
    expect(document.querySelector('.nav-badge [aria-hidden]')!.textContent).toBe('1'); // the counter too
  });

  it('"Comprobar ahora" explains a check in progress and a service that is down', async () => {
    const api: Api = { alerts: [alert('1')], matches: [], check: 'busy' };
    stubApi(api);
    await open('/mis-ayudas');
    const button = root.querySelector<HTMLButtonElement>('[data-check]')!;
    button.click();
    await settle();
    expect(announced()).toBe('Ya se están comprobando las alertas. Inténtalo de nuevo en un minuto.');
    expect(button.textContent).toBe('Comprobar ahora');

    api.check = 'down';
    button.click();
    await settle();
    expect(announced()).toContain('El servicio no está disponible ahora mismo');
  });
});

describe('header counter', () => {
  it('shows the number of unseen matches in the name of the link, and nothing at 0', async () => {
    showAlertBadge(3);
    const link = document.querySelector('a[href="/mis-ayudas"]')!;
    expect(link.querySelector('[aria-hidden]')!.textContent).toBe('3');
    expect(link.textContent).toBe('Mis ayudas3, 3 novedades');
    showAlertBadge(150);
    expect(link.querySelector('[aria-hidden]')!.textContent).toBe('99+');
    showAlertBadge(0);
    expect(link.querySelector('.nav-badge')).toBeNull();
  });

  it('asks the API only with a session', async () => {
    const calls = stubApi({ alerts: [], matches: [match('1')] });
    await refreshAlertBadge();
    expect(calls).toEqual([]);
    saveSession(aneSession());
    await refreshAlertBadge();
    expect(document.querySelector('.nav-badge [aria-hidden]')!.textContent).toBe('1');
  });
});

describe('filtersText', () => {
  it('names the filters', () => {
    expect(filtersText({})).toBe('Sin filtros');
    expect(filtersText({ region: 'España', beneficiary: 'asociacion' })).toBe('Solo estatales · Asociaciones y fundaciones');
  });
});
