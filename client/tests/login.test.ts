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
    const email = root.querySelector<HTMLInputElement>('#email')!;
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe('email-error');
    // "Error: " is visually hidden: the message says it is an error without relying on colour.
    expect(root.querySelector('#email-error')!.textContent).toBe('Error: Escribe un email válido, como nombre@ejemplo.com.');
    expect(document.activeElement).toBe(email); // the first wrong field gets the focus
    expect(root.querySelector<HTMLElement>('[role=alert]')!.hidden).toBe(true); // that one is for API errors
  });

  it('asks for a password of at least 8 characters when creating an account', async () => {
    const fetchMock = stubFetch(201, aneSession());
    await open('/registro');

    fill({ name: 'Ane', email: 'ane@example.com', password: 'corta' });
    submit();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(root.querySelector('#password-error .field-error-text')!.textContent).toBe('La contraseña tiene que tener al menos 8 caracteres.');
    expect(root.querySelector('#name')!.getAttribute('aria-invalid')).toBe('false');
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

  it('clears the error of a field as soon as it is fixed', async () => {
    stubFetch(201, aneSession());
    await open('/registro');
    fill({ name: '', email: 'ane@example.com', password: 'secreto123' });
    submit();
    await settle();

    const name = root.querySelector<HTMLInputElement>('#name')!;
    expect(name.getAttribute('aria-invalid')).toBe('true');
    name.value = 'Ane';
    name.dispatchEvent(new Event('input'));
    expect(name.getAttribute('aria-invalid')).toBe('false');
  });

  it('starts every field with aria-invalid="false" (Firefox and Safari would say "invalid")', async () => {
    await open('/registro');
    const states = [...root.querySelectorAll('input')].map((i) => i.getAttribute('aria-invalid'));
    expect(states).toEqual(['false', 'false', 'false']);
  });

  it('marks and announces a wrong field when the user leaves it', async () => {
    vi.useFakeTimers();
    try {
      await open('/registro');
      const email = root.querySelector<HTMLInputElement>('#email')!;
      email.value = 'ane@';
      email.dispatchEvent(new Event('input'));
      email.dispatchEvent(new Event('blur'));

      expect(email.getAttribute('aria-invalid')).toBe('true');
      vi.advanceTimersByTime(500); // a moment later, once the focus is on the next field
      expect(document.querySelector('#announcer')!.textContent).toBe('Email: Escribe un email válido, como nombre@ejemplo.com.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks a required field the user emptied, as the browser shows it (:user-invalid)', async () => {
    await open('/registro');
    const name = root.querySelector<HTMLInputElement>('#name')!;
    const matches = name.matches.bind(name);
    vi.spyOn(name, 'matches').mockImplementation((s) => s === ':user-invalid' || matches(s));
    name.dispatchEvent(new Event('blur')); // value is empty

    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.getAttribute('aria-describedby')).toBe('name-error');
  });

  it('leaves an empty field alone if the user only went through it', async () => {
    await open('/registro');
    const name = root.querySelector<HTMLInputElement>('#name')!;
    name.dispatchEvent(new Event('blur'));
    expect(name.getAttribute('aria-invalid')).toBe('false');
  });

  it('puts the <h1> before the side panel in the HTML', async () => {
    await open('/login');
    const headings = [...root.querySelectorAll('h1, h2')].map((h) => h.tagName);
    expect(headings).toEqual(['H1', 'H2']);
    expect(root.querySelector<HTMLInputElement>('#email')!.autocomplete).toBe('username');
  });

  it('keeps the hint of the password linked while it is right', async () => {
    await open('/registro');
    expect(root.querySelector('#password')!.getAttribute('aria-describedby')).toBe('password-hint');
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
