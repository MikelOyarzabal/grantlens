// "Mi perfil" (/mi-perfil) and "Convocatorias para ti" on the home page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile, Recommendation, RecommendationsResponse } from '../src/api.ts';
import { INTERESTS } from '../src/filters.ts';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { profileView } from '../src/views/profile.ts';
import { searchView } from '../src/views/search.ts';
import { aneSession, settle } from './helpers.ts';

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: searchView },
  { path: '/mi-perfil', title: 'Mi perfil', view: profileView, auth: true },
  { path: '/login', title: 'Entrar', view: (root) => void (root.innerHTML = '<h1>Entrar</h1>') },
];
const notFound: Route = { path: '*', title: 'x', view: () => {} };

function recommendation(code: string, extra: Partial<Recommendation> = {}): Recommendation {
  return {
    bdns_code: code,
    title: `Convocatoria ${code}`,
    issuing_body: 'Ministerio de Cultura',
    region: 'España',
    deadline: null,
    status: 'unknown',
    score: 0.62,
    snippet: 'Subvenciones para actividades culturales.',
    has_summary: true,
    variant_count: 0,
    interests: ['cultura'],
    reason: 'Por tu interés en Cultura · De ámbito estatal',
    ...extra,
  };
}

interface Api {
  profile?: Profile;
  recommendations?: RecommendationsResponse;
  fail?: 'me' | 'patch' | 'recommendations';
}

function stubApi(api: Api) {
  const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
  const json = (status: number, body?: unknown) => new Response(JSON.stringify(body ?? null), { status });
  const down = () => json(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'down' } });
  const profile: Profile = api.profile ?? {
    region: null, beneficiary_type: null, age_range: null, interests: [], language: 'es',
  }; // prettier-ignore
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = url.replace(/^\/api/, '');
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === '/me/recommendations') {
        if (api.fail === 'recommendations') return down();
        return json(200, api.recommendations ?? { status: 'ok', national_only: false, recommendations: [recommendation('942928')] });
      }
      if (path === '/me' && method === 'GET') {
        return api.fail === 'me' ? down() : json(200, { ...aneSession().user, profile });
      }
      if (path === '/me' && method === 'PATCH') {
        if (api.fail === 'patch') return down();
        Object.assign(profile, body);
        return json(200, { ...aneSession().user, profile });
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
  for (let i = 0; i < 3; i++) await settle();
}

const form = () => root.querySelector<HTMLFormElement>('.profile-form')!;
const checked = () => [...root.querySelectorAll<HTMLInputElement>('input[name="interests"]:checked')].map((i) => i.value);

beforeEach(() => {
  clearSession();
  document.body.innerHTML = '<main id="app" tabindex="-1"></main>';
  root = document.querySelector('#app')!;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Mi perfil', () => {
  it('needs a session', async () => {
    stubApi({});
    await open('/mi-perfil');
    expect(location.pathname).toBe('/login');
  });

  it('shows the saved profile: every interest as a checkbox in a fieldset, and the menus', async () => {
    saveSession(aneSession());
    stubApi({
      profile: { region: 'País Vasco', beneficiary_type: 'persona_fisica', age_range: '18_25', interests: ['educacion', 'movilidad'], language: 'es' },
    });
    await open('/mi-perfil');

    expect(root.querySelector('h1')!.textContent).toBe('Mi perfil');
    const fieldset = root.querySelector('fieldset')!;
    expect(fieldset.firstElementChild!.tagName).toBe('LEGEND');
    expect(fieldset.querySelectorAll('input[type="checkbox"]').length).toBe(Object.keys(INTERESTS).length);
    expect(root.querySelector('label[for="interest-cultura"]')!.textContent).toBe('Cultura');
    expect(checked()).toEqual(['educacion', 'movilidad']);
    expect(root.querySelector<HTMLSelectElement>('#profile-region')!.value).toBe('País Vasco');
    expect(root.querySelector<HTMLSelectElement>('#profile-beneficiary')!.value).toBe('persona_fisica');
    expect(root.querySelector<HTMLSelectElement>('#profile-age')!.value).toBe('18_25');
  });

  it('saves only when the button is pressed, with empty menus as null, and says so', async () => {
    saveSession(aneSession());
    const calls = stubApi({});
    await open('/mi-perfil');

    root.querySelector<HTMLInputElement>('#interest-cultura')!.click();
    root.querySelector<HTMLSelectElement>('#profile-beneficiary')!.value = 'asociacion';
    root.querySelector<HTMLSelectElement>('#profile-beneficiary')!.dispatchEvent(new Event('change'));
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([]); // nothing saved yet

    form().requestSubmit();
    await settle();

    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      { method: 'PATCH', path: '/me', body: { region: null, beneficiary_type: 'asociacion', age_range: null, interests: ['cultura'] } },
    ]);
    expect(root.querySelector('[role="status"]')!.textContent).toBe(
      'Perfil guardado. Tus convocatorias recomendadas están en la portada.',
    );
    expect(root.querySelector('button[type="submit"]')!.textContent).toBe('Guardar perfil');
  });

  it('can clear every interest', async () => {
    saveSession(aneSession());
    const calls = stubApi({ profile: { region: null, beneficiary_type: null, age_range: null, interests: ['cultura'], language: 'es' } });
    await open('/mi-perfil');
    root.querySelector<HTMLInputElement>('#interest-cultura')!.click();
    form().requestSubmit();
    await settle();

    expect(calls.at(-1)!.body!.interests).toEqual([]);
    expect(root.querySelector('[role="status"]')!.textContent).toContain('Elige algún interés');
  });

  it('says when saving fails, and keeps what was chosen', async () => {
    saveSession(aneSession());
    stubApi({ fail: 'patch' });
    await open('/mi-perfil');
    root.querySelector<HTMLInputElement>('#interest-vivienda')!.click();
    form().requestSubmit();
    await settle();

    expect(root.querySelector('[role="status"]')!.textContent).toContain('No se ha guardado');
    expect(checked()).toEqual(['vivienda']);
  });

  it('offers to try again when the profile cannot be loaded', async () => {
    saveSession(aneSession());
    const api: Api = { fail: 'me' };
    stubApi(api);
    await open('/mi-perfil');
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('No se ha podido cargar tu perfil');

    stubApi({});
    root.querySelector<HTMLButtonElement>('[data-retry]')!.click();
    await settle();
    expect(form()).not.toBeNull();
  });
});

describe('Convocatorias para ti (home page)', () => {
  it('lists the recommendations with their reason, above the examples', async () => {
    saveSession(aneSession());
    stubApi({
      recommendations: {
        status: 'ok',
        national_only: false,
        recommendations: [
          recommendation('942928'),
          recommendation('936919', { region: 'País Vasco', reason: 'Por tu interés en Educación y becas · En País Vasco' }),
        ],
      },
    });
    await open('/');

    const section = root.querySelector('section.for-you')!;
    expect(section.querySelector('h2')!.textContent).toBe('Convocatorias para ti');
    expect([...section.querySelectorAll('.grant-card-reason')].map((p) => p.textContent)).toEqual([
      'Por tu interés en Cultura · De ámbito estatal',
      'Por tu interés en Educación y becas · En País Vasco',
    ]);
    expect(section.querySelector<HTMLAnchorElement>('.grant-card-link')!.getAttribute('href')).toBe('/grants/942928');
    expect(section.compareDocumentPosition(root.querySelector('.examples')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(section.querySelector('.alert--info')).toBeNull();
  });

  it('is not shown, and not asked for, without a session', async () => {
    const calls = stubApi({});
    await open('/');
    expect(root.querySelector('.for-you')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('is not shown on a search', async () => {
    saveSession(aneSession());
    const calls = stubApi({});
    await open('/?q=becas');
    expect(root.querySelector('.for-you')).toBeNull();
    expect(calls.some((c) => c.path === '/me/recommendations')).toBe(false);
  });

  it('asks to fill in the profile when it has no interests', async () => {
    saveSession(aneSession());
    stubApi({ recommendations: { status: 'empty_profile', national_only: true, recommendations: [] } });
    await open('/');

    expect(root.querySelector('.for-you h3')!.textContent).toBe('Cuéntanos qué te interesa');
    expect(root.querySelector('.for-you .state a')!.getAttribute('href')).toBe('/mi-perfil');
    expect(root.querySelector('.for-you .alert--info')).toBeNull(); // nothing searched yet
  });

  it('says when nothing is clear, and that only State grants are shown without a region', async () => {
    saveSession(aneSession());
    stubApi({ recommendations: { status: 'no_clear_results', national_only: true, recommendations: [] } });
    await open('/');

    expect(root.querySelector('.for-you h3')!.textContent).toBe('Ahora no hay convocatorias claras para tu perfil');
    expect(root.querySelector('.for-you .alert--info')!.textContent).toContain('solo ves convocatorias estatales');
  });

  it('offers to try again when the recommendations cannot be loaded', async () => {
    saveSession(aneSession());
    stubApi({ fail: 'recommendations' });
    await open('/');
    expect(root.querySelector('.for-you [role="alert"]')!.textContent).toContain('no está disponible');

    stubApi({});
    root.querySelector<HTMLButtonElement>('.for-you [data-retry]')!.click();
    await settle();
    expect(root.querySelectorAll('.for-you .grant-card').length).toBe(1);
  });
});
