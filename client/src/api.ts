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
};

// The gateway could not reach a service (502/503/504: stopped, or restarting after an
// update), or the browser could not reach the gateway (status 0). Worth trying again soon.
export function isUnavailable(err: unknown): boolean {
  return err instanceof ApiError && [0, 502, 503, 504].includes(err.status);
}

// Only a real 404 NOT_FOUND answer means that something does not exist. Any other failure
// (a service restarting, the network) must not be shown as "not found".
export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.code === 'NOT_FOUND';
}

export function errorMessage(err: unknown): string {
  if (isUnavailable(err)) return MESSAGES.SERVICE_UNAVAILABLE;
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

// --- Grant detail (search-service) ---

export interface GrantDetail {
  bdns_code: string;
  title: string;
  issuing_body: string | null;
  region: string | null;
  beneficiary_types: string[];
  budget_eur: number | null;
  open_date: string | null;
  deadline: string | null;
  deadline_text: string | null;
  status: GrantStatus;
  source_url: string;
  boe_id: string | null;
  purpose: string | null;
  regulatory_bases: string | null;
  regulatory_bases_url: string | null;
  application_url: string | null;
  extract: string | null;
  text_source: 'extract' | 'fields' | 'pdf' | null;
  ai_summary: string | null;
  ai_summary_model: string | null;
  ai_summary_at: string | null;
  updated_at: string;
}

export function getGrant(code: string): Promise<GrantDetail> {
  return request<GrantDetail>('GET', `/grants/${encodeURIComponent(code)}`);
}

// --- Saved grants ("Mis ayudas", users-service) ---

export type FavoriteStatus = 'interested' | 'applying' | 'applied' | 'discarded';

export interface Favorite {
  id: string;
  grant_id: string; // BDNS code
  title_snapshot: string;
  deadline_snapshot: string | null;
  status: FavoriteStatus;
  notes: string | null;
  saved_at: string;
}

export async function listFavorites(): Promise<Favorite[]> {
  return (await request<{ favorites: Favorite[] }>('GET', '/favorites')).favorites;
}

// The title and deadline are copied, so "Mis ayudas" works even if the grant disappears.
export function saveFavorite(grant: { bdns_code: string; title: string; deadline: string | null }): Promise<Favorite> {
  return request<Favorite>('POST', '/favorites', {
    grant_id: grant.bdns_code,
    title_snapshot: grant.title,
    deadline_snapshot: grant.deadline,
  });
}

export function deleteFavorite(id: string): Promise<void> {
  return request<void>('DELETE', `/favorites/${encodeURIComponent(id)}`);
}

export interface FavoriteChanges {
  status?: FavoriteStatus;
  notes?: string | null;
}

export function updateFavorite(id: string, changes: FavoriteChanges): Promise<Favorite> {
  return request<Favorite>('PATCH', `/favorites/${encodeURIComponent(id)}`, changes);
}

// "Deshacer" after removing one: saves it again with the same copy, status and notes
// (users-service gives it a new id).
export function restoreFavorite(favorite: Favorite): Promise<Favorite> {
  return request<Favorite>('POST', '/favorites', {
    grant_id: favorite.grant_id,
    title_snapshot: favorite.title_snapshot,
    deadline_snapshot: favorite.deadline_snapshot,
    status: favorite.status,
    notes: favorite.notes,
  });
}
