import { beforeEach, describe, expect, it } from 'vitest';
import { matchRoute, navigate, startRouter, type Route } from '../src/router.ts';
import { clearSession, saveSession } from '../src/session.ts';
import { aneSession, settle } from './helpers.ts';

function text(value: string) {
  return (root: HTMLElement) => {
    root.textContent = value;
  };
}

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: text('search') },
  {
    path: '/grants/:code',
    title: 'Convocatoria',
    view: (root, { params }) => {
      root.textContent = `grant ${params.code}`;
    },
  },
  { path: '/mis-ayudas', title: 'Mis ayudas', view: text('dashboard'), auth: true },
  {
    path: '/login',
    title: 'Entrar',
    view: (root, { query }) => {
      root.textContent = `login next=${query.get('next')}`;
    },
  },
];
const notFound: Route = { path: '*', title: 'No encontrada', view: text('not found') };

let root: HTMLElement;

async function open(path: string): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML =
    '<nav><a href="/">Buscar</a><a href="/mis-ayudas">Mis ayudas</a></nav><main></main>';
  root = document.querySelector('main')!;
});

describe('matchRoute', () => {
  it('reads the parameters of the path', () => {
    expect(matchRoute(routes, '/grants/939853')).toMatchObject({ route: routes[1], params: { code: '939853' } });
    expect(matchRoute(routes, '/grants/939853/')?.params.code).toBe('939853');
    expect(matchRoute(routes, '/')?.route).toBe(routes[0]);
  });

  it('returns null for an unknown path', () => {
    expect(matchRoute(routes, '/grants')).toBeNull();
    expect(matchRoute(routes, '/grants/1/2')).toBeNull();
  });
});

describe('router', () => {
  it('draws the view of the current URL and sets the title', async () => {
    await open('/grants/939853');

    expect(root.textContent).toBe('grant 939853');
    expect(document.title).toBe('Convocatoria · GrantLens');
  });

  it('draws the "not found" page for an unknown URL', async () => {
    await open('/nada');
    expect(root.textContent).toBe('not found');
  });

  it('sends a page for logged-in users to /login, remembering where to go back', async () => {
    await open('/mis-ayudas?tab=1');
    await settle();

    expect(location.pathname).toBe('/login');
    expect(root.textContent).toBe('login next=/mis-ayudas?tab=1');
  });

  it('opens a page for logged-in users with a session', async () => {
    saveSession(aneSession());
    await open('/mis-ayudas');
    expect(root.textContent).toBe('dashboard');
  });

  it('follows links of the app without reloading the page, and marks the current one', async () => {
    saveSession(aneSession());
    await open('/');
    document.querySelector<HTMLAnchorElement>('a[href="/mis-ayudas"]')!.click();
    await settle();

    expect(location.pathname).toBe('/mis-ayudas');
    expect(root.textContent).toBe('dashboard');
    expect(document.querySelector('a[href="/mis-ayudas"]')!.getAttribute('aria-current')).toBe('page');
    expect(document.querySelector('a[href="/"]')!.hasAttribute('aria-current')).toBe(false);
  });

  it('moves the focus with "Saltar al contenido" without drawing the page again', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<a class="skip-link" href="#app">Saltar al contenido</a>');
    root.id = 'app';
    root.tabIndex = -1;
    await open('/grants/7');
    root.firstChild!.textContent = 'still the same page';
    document.querySelector<HTMLAnchorElement>('.skip-link')!.click();
    await settle();

    expect(document.activeElement).toBe(root);
    expect(location.pathname + location.hash).toBe('/grants/7'); // no #app in the URL
    expect(root.textContent).toBe('still the same page');
  });

  it('goes back with the browser button', async () => {
    await open('/');
    navigate('/grants/1');
    await settle();
    expect(root.textContent).toBe('grant 1');

    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    history.back();
    await popped;
    await settle();

    expect(root.textContent).toBe('search');
  });
});
