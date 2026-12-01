// The logged-in user: the JWT returned by /api/auth/login or /api/auth/register, and the
// user's public data. Kept in localStorage so the session survives a page reload.

export interface User {
  id: string;
  email: string;
  name: string;
  created_at: string;
}

export interface Session {
  token: string;
  user: User;
}

const KEY = 'grantlens.session';
const listeners = new Set<() => void>();

// In memory too, so the app still works (until a reload) if the browser blocks localStorage.
// `undefined` = not read from localStorage yet.
let cached: Session | null | undefined;

// Seconds since 1970 when the token expires ("exp" claim), or null if it cannot be read.
// The signature is not checked here: the gateway does that on every request.
export function tokenExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(payload)) as { exp?: unknown };
    return typeof exp === 'number' ? exp : null;
  } catch {
    return null;
  }
}

function load(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null; // storage blocked or a damaged value
  }
}

// The current session, or null if there is none or its token has expired.
export function getSession(): Session | null {
  if (cached === undefined) cached = load();
  if (cached) {
    const exp = tokenExpiry(cached.token);
    if (exp !== null && exp * 1000 <= Date.now()) clearSession();
  }
  return cached;
}

export function saveSession(session: Session): void {
  cached = session;
  try {
    localStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    // Without storage the session lasts until the page is reloaded.
  }
  notify();
}

export function clearSession(): void {
  const hadSession = Boolean(cached ?? load());
  cached = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to remove
  }
  if (hadSession) notify();
}

// Called whenever the user logs in or out (the header and the router listen).
export function onSessionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}
