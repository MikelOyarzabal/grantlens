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
    variant_count: 0,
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

describe('no clear results (minimum score, task 4.2)', () => {
  // The API with a minimum score: no clear result unless approximate=true.
  function stubUnclear() {
    const fetchMock = vi.fn(async (url: string) => {
      const parsed = new URL(url, 'http://localhost');
      const approximate = parsed.searchParams.get('approximate') === 'true';
      const results = approximate ? [result(1, { score: 0.41 }), result(2, { score: 0.39 })] : [];
      return new Response(
        JSON.stringify({ query: parsed.searchParams.get('q'), results, min_score: 0.52, approximate, approximate_available: !approximate }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('says there are no clear results and offers the approximate ones', async () => {
    stubUnclear();
    await open('/?q=xqzwv+plutonio+marciano');

    expect(root.querySelector('.state-title')!.textContent).toBe('No hay resultados claros para tu búsqueda');
    expect(root.querySelector('[role=status]')!.textContent).toBe('No hay resultados claros para esta búsqueda.');
    expect(root.querySelector('[data-approximate]')!.textContent).toBe('Ver resultados aproximados');
    expect(root.querySelectorAll('.grant-card')).toHaveLength(0);
  });

  it('shows the approximate results marked as poco relevantes, with the focus on the first', async () => {
    const fetchMock = stubUnclear();
    await open('/?q=xqzwv+plutonio+marciano');
    root.querySelector<HTMLButtonElement>('[data-approximate]')!.click();
    await settle();

    expect(apiUrl(fetchMock, 1).searchParams.get('approximate')).toBe('true');
    const chips = [...root.querySelectorAll('.chip--low-relevance')].map((c) => c.textContent);
    expect(chips).toEqual(['Poco relevante', 'Poco relevante']); // in words, not only a color
    expect(root.querySelector('.results-approximate')!.textContent).toContain('probablemente no te sirvan');
    expect(root.querySelector('[role=status]')!.textContent).toBe('2 resultados aproximados, poco relevantes.');
    expect(document.activeElement).toBe(root.querySelector('.grant-card-link'));
    expect(location.search).toContain('approximate=true'); // a reload keeps them
  });

  it('offers an alert only once the approximate results are shown', async () => {
    stubUnclear();
    await open('/?q=xqzwv+plutonio+marciano');
    expect(root.querySelector('.alert-offer')).toBeNull(); // "como estas": there is nothing yet

    root.querySelector<HTMLButtonElement>('[data-approximate]')!.click();
    await settle();
    expect(root.querySelector('.alert-offer')).not.toBeNull();
  });

  it('opens the approximate results straight from the URL', async () => {
    const fetchMock = stubUnclear();
    await open('/?q=xqzwv+plutonio+marciano&approximate=true');
    expect(apiUrl(fetchMock).searchParams.get('approximate')).toBe('true');
    expect(root.querySelectorAll('.chip--low-relevance')).toHaveLength(2);
  });

  it('keeps the filters and offers to search without them', async () => {
    stubUnclear();
    await open('/?q=xqzwv&region=Pa%C3%ADs+Vasco');
    const links = [...root.querySelectorAll<HTMLAnchorElement>('.state-actions a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/?q=xqzwv']);
  });

  it('a clear search shows no marks', async () => {
    stubSearch(() => 3);
    await open('/?q=becas');
    expect(root.querySelectorAll('.chip--low-relevance')).toHaveLength(0);
    expect(root.querySelector('.results-approximate')).toBeNull();
  });
});

describe('near-identical grants (task 4.6)', () => {
  it('says how many more grants of the same call there are, in singular and plural', async () => {
    const results = [result(1, { variant_count: 1 }), result(2, { variant_count: 3 }), result(3)];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ query: 'q', results, min_score: 0.47, approximate: false, approximate_available: false }), { status: 200 })),
    );
    await open('/?q=becas');
    const notes = [...root.querySelectorAll('.grant-card')].map((c) => c.querySelector('.grant-card-variants')?.textContent ?? null);
    expect(notes).toEqual(['y 1 más de la misma convocatoria', 'y 3 más de la misma convocatoria', null]);
  });
});
