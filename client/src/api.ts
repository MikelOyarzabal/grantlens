// Client of the GrantLens API. Every call goes to the gateway under /api (PLAN.md, rule 1)
// and sends the JWT of the session, if there is one.
import { clearSession, getSession, type Session, type User } from './session.ts';
import type { GrantStatus } from './ui.ts';

// An error answered by the API ({ "error": { "code", "message" } }) or a network failure.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// Text for the user (in Spanish) for the error codes the UI can show.
const MESSAGES: Record<string, string> = {
  EMAIL_TAKEN: 'Ya hay una cuenta con ese email. Prueba a entrar.',
  INVALID_CREDENTIALS: 'El email o la contraseña no son correctos.',
  VALIDATION_ERROR: 'Revisa los datos del formulario.',
  UNAUTHORIZED: 'Tu sesión ha caducado. Vuelve a entrar.',
  RATE_LIMITED: 'Demasiados intentos seguidos. Espera un minuto y vuelve a probar.',
  SERVICE_UNAVAILABLE: 'El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.',
  NETWORK_ERROR: 'No se ha podido conectar con GrantLens. Comprueba tu conexión.',
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return MESSAGES[err.code] ?? 'Ha ocurrido un error inesperado.';
  return 'Ha ocurrido un error inesperado.';
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  // Only with a body: Fastify answers 400 to a body-less request that says it has JSON.
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const session = getSession();
  if (session) headers.Authorization = `Bearer ${session.token}`;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }

  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    // The token was refused (expired, or signed with an old secret): log out.
    if (res.status === 401 && session) clearSession();
    throw new ApiError(res.status, error?.code ?? 'HTTP_ERROR', error?.message ?? res.statusText);
  }
  return data as T;
}

// --- Auth (users-service, through the gateway) ---

export function register(email: string, password: string, name: string): Promise<Session> {
  return request<Session>('POST', '/auth/register', { email, password, name });
}

export function login(email: string, password: string): Promise<Session> {
  return request<Session>('POST', '/auth/login', { email, password });
}

// --- Profile ---

export interface Profile {
  region: string | null;
  beneficiary_type: string | null;
  age_range: string | null;
  interests: string[];
  language: string;
}

export interface Me extends User {
  profile: Profile;
}

export function getMe(): Promise<Me> {
  return request<Me>('GET', '/me');
}

// --- Search (search-service, through the gateway) ---

export interface SearchParams {
  q: string;
  region?: string;
  beneficiary?: string;
  deadline_after?: string; // YYYY-MM-DD
  include_closed?: boolean;
  limit?: number;
}

export interface SearchResult {
  bdns_code: string;
  title: string;
  issuing_body: string | null;
  region: string | null;
  deadline: string | null;
  status: GrantStatus;
  score: number;
  snippet: string;
  has_summary: boolean;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
}

// The query string of /api/grants/search: only the filters that are set.
export function searchQueryString(params: SearchParams): string {
  const query = new URLSearchParams({ q: params.q });
  if (params.region) query.set('region', params.region);
  if (params.beneficiary) query.set('beneficiary', params.beneficiary);
  if (params.deadline_after) query.set('deadline_after', params.deadline_after);
  if (params.include_closed) query.set('include_closed', 'true');
  if (params.limit) query.set('limit', String(params.limit));
  return query.toString();
}

export function searchGrants(params: SearchParams): Promise<SearchResponse> {
  return request<SearchResponse>('GET', `/grants/search?${searchQueryString(params)}`);
}
