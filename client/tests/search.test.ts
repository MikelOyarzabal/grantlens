import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../src/api.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession } from '../src/session.ts';
import { paramsFromQuery, searchUrl, searchView } from '../src/views/search.ts';
import { settle } from './helpers.ts';

const routes: Route[] = [{ path: '/', title: 'Buscar', view: searchView }];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

function result(n: number, extra: Partial<SearchResult> = {}): SearchResult {
  return {
    bdns_code: String(900000 + n),
    title: `Convocatoria ${n}`,
    issuing_body: 'Gobierno Vasco',
    region: 'País Vasco',
    deadline: '2026-12-15',
    status: 'open',
    score: 0.8,
    snippet: `Fragmento ${n}`,
    has_summary: false,
    ...extra,
  };
}

// Fake API: answers each search with `count(url)` results and records the URLs.
function stubSearch(count: (url: URL) => number | Error) {
  const fetchMock = vi.fn(async (url: string) => {
    const parsed = new URL(url, 'http://localhost');
    const n = count(parsed);
    if (n instanceof Error) {
      return new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: n.message } }), { status: 503 });
    }
    const results = Array.from({ length: n }, (_, i) => result(i + 1));
    return new Response(JSON.stringify({ query: parsed.searchParams.get('q'), results }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function apiUrl(fetchMock: ReturnType<typeof stubSearch>, call = 0): URL {
  return new URL(fetchMock.mock.calls[call][0], 'http://localhost');
}

let root: HTMLElement;

async function open(path: string): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
  await settle();
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML = '<main></main>';
  root = document.querySelector('main')!;
});

afterEach(() => vi.unstubAllGlobals());

describe('search URL', () => {
  it('reads a search from the URL and keeps only valid filters', () => {
    const params = paramsFromQuery(
      new URLSearchParams('q= becas &region=País Vasco&beneficiary=persona_fisica&deadline_after=2026-12-01&include_closed=true&limit=20'),
    );
    expect(params).toEqual({
      q: 'becas', region: 'País Vasco', beneficiary: 'persona_fisica',
      deadline_after: '2026-12-01', include_closed: true, limit: 20,
    }); // prettier-ignore

    const bad = paramsFromQuery(new URLSearchParams('q=becas&region=Bilbao&beneficiary=sin_especificar&deadline_after=mañana&limit=500'));
    expect(bad).toEqual({ q: 'becas', limit: 50 }); // a hand-edited URL never reaches the API as a 422
    expect(paramsFromQuery(new URLSearchParams('q=a'))).toBeNull();
  });

  it('writes the same search back as a URL, without the default limit', () => {
    expect(searchUrl({ q: 'becas Erasmus', region: 'España', limit: 10 })).toBe('/?q=becas+Erasmus&region=Espa%C3%B1a');
    expect(paramsFromQuery(new URL(searchUrl({ q: 'x y', include_closed: true, limit: 30 }), 'http://l').searchParams)).toEqual({
      q: 'x y', include_closed: true, limit: 30,
    }); // prettier-ignore
  });
});

describe('search view', () => {
  it('shows example searches before the first search', async () => {
    const fetchMock = stubSearch(() => 0);
    await open('/');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(root.querySelector('search form')).not.toBeNull();
    const examples = [...root.querySelectorAll<HTMLAnchorElement>('.example-link')];
    expect(examples.length).toBeGreaterThan(0);
    expect(examples[0].getAttribute('href')).toMatch(/^\/\?q=/);
  });

  it('searches with the URL parameters and lists the results', async () => {
    const fetchMock = stubSearch(() => 3);
    await open('/?q=becas%20Erasmus&region=Pa%C3%ADs%20Vasco&include_closed=true');

    const url = apiUrl(fetchMock);
    expect(url.pathname).toBe('/api/grants/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: 'becas Erasmus', region: 'País Vasco', include_closed: 'true', limit: '10',
    }); // prettier-ignore

    expect(root.querySelectorAll('.card-list > li .grant-card')).toHaveLength(3);
    expect(root.querySelector('[role=status]')!.textContent).toBe('3 convocatorias con los filtros elegidos, ordenadas por relevancia.');
    // The form shows the search that was made.
    expect(root.querySelector<HTMLInputElement>('#q')!.value).toBe('becas Erasmus');
    expect(root.querySelector<HTMLSelectElement>('#region')!.value).toBe('País Vasco');
    expect(root.querySelector<HTMLInputElement>('#include_closed')!.checked).toBe(true);
    expect(root.querySelector('details.filters')!.hasAttribute('open')).toBe(true);
  });

  it('submits the form as a new URL with only the filters that are set', async () => {
    stubSearch(() => 1);
    await open('/');

    root.querySelector<HTMLInputElement>('#q')!.value = '  ayudas alquiler  ';
    root.querySelector<HTMLSelectElement>('#beneficiary')!.value = 'persona_fisica';
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();

    expect(location.pathname + location.search).toBe('/?q=ayudas+alquiler&beneficiary=persona_fisica');
    expect(root.querySelectorAll('.grant-card')).toHaveLength(1);
  });

  it('does not search with less than 2 characters', async () => {
    const fetchMock = stubSearch(() => 1);
    await open('/');

    root.querySelector<HTMLInputElement>('#q')!.value = 'a';
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(root.querySelector('#q')!.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('#q-error')!.textContent).toBe('Error: Escribe al menos 2 caracteres.');
  });

  it('suggests searching without filters when nothing is found', async () => {
    stubSearch(() => 0);
    await open('/?q=placas%20solares&region=Ceuta');

    expect(root.querySelector('.state-title')!.textContent).toBe('No hemos encontrado convocatorias');
    expect(root.querySelector('.state-actions a')!.getAttribute('href')).toBe('/?q=placas+solares');
  });

  it('shows the error and tries again', async () => {
    let fail = true;
    stubSearch(() => (fail ? new Error('down') : 2));
    await open('/?q=becas');

    expect(root.querySelector('[role=alert]')!.textContent).toContain('El servicio no está disponible');
    fail = false;
    root.querySelector<HTMLButtonElement>('[data-retry]')!.click();
    await settle();
    expect(root.querySelectorAll('.grant-card')).toHaveLength(2);
  });

  it('says the service is unavailable when the gateway answers 503', async () => {
    stubSearch(() => new Error('search-service is not available'));
    await open('/?q=becas');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('El servicio no está disponible ahora mismo');
    expect(root.querySelector('[data-retry]')!.textContent).toBe('Reintentar');
  });

  it('shows more results in place, and moves the focus to the first new one', async () => {
    const fetchMock = stubSearch((url) => Number(url.searchParams.get('limit')));
    await open('/?q=becas');

    expect(root.querySelectorAll('.grant-card')).toHaveLength(10);
    root.querySelector<HTMLButtonElement>('[data-more]')!.click();
    await settle();

    expect(apiUrl(fetchMock, 1).searchParams.get('limit')).toBe('20');
    expect(root.querySelectorAll('.grant-card')).toHaveLength(20);
    expect(document.activeElement!.textContent).toBe('Convocatoria 11');
    expect(location.search).toBe('?q=becas&limit=20'); // a reload keeps the longer list
  });

  it('has no "more" button when the results do not fill the page', async () => {
    stubSearch(() => 4);
    await open('/?q=becas');
    expect(root.querySelector('[data-more]')).toBeNull();
    expect(root.querySelector('[role=status]')!.textContent).toBe('4 convocatorias, ordenadas por relevancia.');
  });
});
