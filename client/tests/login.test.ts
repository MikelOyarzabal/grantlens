import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startRouter, type Route } from '../src/router.ts';
import { clearSession, getSession, saveSession } from '../src/session.ts';
import { loginView, safeNext } from '../src/views/login.ts';
import { aneSession, settle, stubFetch } from './helpers.ts';

function text(value: string) {
  return (root: HTMLElement) => {
    root.textContent = value;
  };
}

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: text('search') },
  { path: '/mis-ayudas', title: 'Mis ayudas', view: text('dashboard'), auth: true },
  { path: '/login', title: 'Entrar', view: loginView('login') },
  { path: '/registro', title: 'Crear cuenta', view: loginView('register') },
];
const notFound: Route = { path: '*', title: 'x', view: text('not found') };

let root: HTMLElement;

async function open(path: string): Promise<void> {
  history.replaceState(null, '', path);
  await startRouter({ routes, root, notFound });
}

function fill(values: Record<string, string>): void {
  for (const [id, value] of Object.entries(values)) {
    root.querySelector<HTMLInputElement>(`#${id}`)!.value = value;
  }
}

function submit(): void {
  root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
}

function sentBody(fetchMock: ReturnType<typeof stubFetch>): unknown {
  return JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
}

beforeEach(() => {
  clearSession();
  localStorage.clear();
  document.body.innerHTML = '<main></main>';
  root = document.querySelector('main')!;
});

afterEach(() => vi.unstubAllGlobals());

describe('login view', () => {
  it('logs in, keeps the session and goes back to the page that asked for it', async () => {
    const fetchMock = stubFetch(200, aneSession());
    await open('/login?next=%2Fmis-ayudas');

    fill({ email: ' ane@example.com ', password: 'secreto123' });
    submit();
    await settle();

    expect(sentBody(fetchMock)).toEqual({ email: 'ane@example.com', password: 'secreto123' });
    expect(getSession()?.user.name).toBe('Ane');
    expect(location.pathname).toBe('/mis-ayudas');
    expect(root.textContent).toBe('dashboard');
  });

  it('shows the error in Spanish and stays on the form', async () => {
    stubFetch(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    await open('/login');

    fill({ email: 'ane@example.com', password: 'una-contrasena-mala' });
    submit();
    await settle();

    const error = root.querySelector<HTMLElement>('[role=alert]')!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('El email o la contraseña no son correctos.');
    expect(location.pathname).toBe('/login');
    expect(root.querySelector('button')!.disabled).toBe(false);
  });

  it('checks the fields before calling the API', async () => {
    const fetchMock = stubFetch(200, aneSession());
    await open('/registro');

    fill({ name: 'Ane', email: 'no-es-un-email', password: 'secreto123' });
    submit();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('El email no parece válido.');
  });

  it('asks for a password of at least 8 characters when creating an account', async () => {
    const fetchMock = stubFetch(201, aneSession());
    await open('/registro');

    fill({ name: 'Ane', email: 'ane@example.com', password: 'corta' });
    submit();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('La contraseña tiene que tener al menos 8 caracteres.');
  });

  it('creates an account with the name and logs in', async () => {
    const fetchMock = stubFetch(201, aneSession());
    await open('/registro');

    fill({ name: ' Ane ', email: 'ane@example.com', password: 'secreto123' });
    submit();
    await settle();

    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/register');
    expect(sentBody(fetchMock)).toMatchObject({ name: 'Ane' });
    expect(location.pathname).toBe('/');
  });

  it('keeps ?next when switching between login and register', async () => {
    await open('/login?next=%2Fmis-ayudas');
    const link = root.querySelector<HTMLAnchorElement>('.auth-switch a')!;
    expect(link.getAttribute('href')).toBe('/registro?next=%2Fmis-ayudas');
  });

  it('skips the form when the user is already logged in', async () => {
    saveSession(aneSession());
    await open('/login?next=%2Fmis-ayudas');
    await settle();

    expect(location.pathname).toBe('/mis-ayudas');
    expect(root.textContent).toBe('dashboard');
  });

  it('only goes back to pages of this app', () => {
    expect(safeNext('/mis-ayudas')).toBe('/mis-ayudas');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});
