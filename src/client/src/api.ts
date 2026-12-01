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
  CHECK_IN_PROGRESS: 'Ya se están comprobando las alertas. Inténtalo de nuevo en un minuto.',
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

// Only the fields sent are changed; null clears one.
export type ProfileChanges = Partial<Pick<Profile, 'region' | 'beneficiary_type' | 'age_range' | 'interests'>>;

export function updateProfile(changes: ProfileChanges): Promise<Me> {
  return request<Me>('PATCH', '/me', changes);
}

// "Convocatorias para ti": up to 5 grants for the profile, each with why it is recommended.
export interface Recommendation {
  bdns_code: string;
  title: string;
  issuing_body: string | null;
  region: string | null;
  deadline: string | null;
  status: GrantStatus;
  score: number;
  snippet: string;
  has_summary: boolean;
  variant_count: number;
  interests: string[];
  reason: string; // e.g. "Por tu interés en Cultura · En País Vasco"
}

export interface RecommendationsResponse {
  // empty_profile: no interests chosen; no_clear_results: no grant is close enough.
  status: 'ok' | 'empty_profile' | 'no_clear_results';
  national_only: boolean; // the profile has no region: only grants of the State
  recommendations: Recommendation[];
}

export function getRecommendations(): Promise<RecommendationsResponse> {
  return request<RecommendationsResponse>('GET', '/me/recommendations');
}

// --- Search (search-service, through the gateway) ---

export interface SearchParams {
  q: string;
  region?: string;
  beneficiary?: string;
  deadline_after?: string; // YYYY-MM-DD
  include_closed?: boolean;
  limit?: number;
  approximate?: boolean; // also when no result reaches the minimum score (task 4.2)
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
  // Other near-identical grants of the same call that the search does not list (task 4.6).
  variant_count: number;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  min_score: number;
  // The results are below the minimum score: shown as "poco relevantes" (only with approximate).
  approximate: boolean;
  // No result reached the minimum score, but there are weaker ones to show if the user asks.
  approximate_available: boolean;
}

// The query string of /api/grants/search: only the filters that are set.
export function searchQueryString(params: SearchParams): string {
  const query = new URLSearchParams({ q: params.q });
  if (params.region) query.set('region', params.region);
  if (params.beneficiary) query.set('beneficiary', params.beneficiary);
  if (params.deadline_after) query.set('deadline_after', params.deadline_after);
  if (params.include_closed) query.set('include_closed', 'true');
  if (params.limit) query.set('limit', String(params.limit));
  if (params.approximate) query.set('approximate', 'true');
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
  // Whether the server has an LLM for the assistant (false with LLM_PROVIDER=none)
  assistant_enabled: boolean;
  variants: GrantVariant[];
}

// Another grant of the same call: same body, same official text, a title that starts the same.
export interface GrantVariant {
  bdns_code: string;
  title: string;
  deadline: string | null;
  status: GrantStatus;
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

// --- Alerts (task 3.3, users-service) ---

export type AlertFrequency = 'daily' | 'weekly';

export interface AlertFilters {
  region?: string;
  beneficiary?: string;
}

export interface Alert {
  id: string;
  query_text: string;
  filters: AlertFilters;
  frequency: AlertFrequency;
  last_sent_at: string | null;
  last_checked_at: string | null;
  created_at: string;
}

// A new grant found by an alert.
export interface AlertMatch {
  id: string;
  alert_id: string;
  query_text: string;
  grant_id: string; // BDNS code
  title_snapshot: string;
  deadline_snapshot: string | null;
  matched_at: string;
  seen_at: string | null;
}

export async function listAlerts(): Promise<Alert[]> {
  return (await request<{ alerts: Alert[] }>('GET', '/alerts')).alerts;
}

export function createAlert(query_text: string, filters: AlertFilters, frequency: AlertFrequency = 'weekly'): Promise<Alert> {
  return request<Alert>('POST', '/alerts', { query_text, filters, frequency });
}

export function updateAlert(id: string, frequency: AlertFrequency): Promise<Alert> {
  return request<Alert>('PATCH', `/alerts/${encodeURIComponent(id)}`, { frequency });
}

export function deleteAlert(id: string): Promise<void> {
  return request<void>('DELETE', `/alerts/${encodeURIComponent(id)}`);
}

export async function listAlertMatches(onlyUnseen = true): Promise<AlertMatch[]> {
  return (await request<{ matches: AlertMatch[] }>('GET', `/alerts/matches?unseen=${onlyUnseen}`)).matches;
}

export async function unseenMatchCount(): Promise<number> {
  return (await request<{ unseen: number }>('GET', '/alerts/matches/count')).unseen;
}

export function markMatchSeen(id: string, seen = true): Promise<AlertMatch> {
  return request<AlertMatch>('PATCH', `/alerts/matches/${encodeURIComponent(id)}`, { seen });
}

export function markAllMatchesSeen(): Promise<{ updated: number }> {
  return request('POST', '/alerts/matches/seen');
}

// "Comprobar ahora": runs the user's alerts at once, instead of waiting for the daily job.
export function checkAlertsNow(): Promise<{ checked: number; new_matches: number }> {
  return request('POST', '/alerts/check');
}

// --- Assistant "¿Cumplo los requisitos?" (task 3.5, search-service) ---

export interface AssistantFragment {
  number: number; // as cited in the answer: [1], [2]...
  chunk_index: number;
  text: string;
  score: number;
}

interface AssistantEvents {
  onStart: (fragments: AssistantFragment[], sourceUrl: string) => void;
  onText: (piece: string) => void;
}

// The answer arrives as it is written: one JSON object per line ("start", then "delta"s, and
// "done" or "error"). Resolves with the whole answer.
export async function askAssistant(bdnsCode: string, question: string, events: AssistantEvents): Promise<string> {
  const session = getSession();
  const headers: Record<string, string> = { Accept: 'application/x-ndjson', 'Content-Type': 'application/json' };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  let res: Response;
  try {
    res = await fetch('/api/assistant/chat?stream=true', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bdns_code: bdnsCode, question }),
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network error');
  }
  if (!res.ok || !res.body) {
    const data: unknown = await res.json().catch(() => null);
    const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 401 && session) clearSession();
    throw new ApiError(res.status, error?.code ?? 'HTTP_ERROR', error?.message ?? res.statusText);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let answer = '';
  const handle = (line: string): boolean => {
    if (!line.trim()) return false;
    const event = JSON.parse(line) as { type: string; [key: string]: unknown };
    if (event.type === 'start') events.onStart(event.fragments as AssistantFragment[], event.source_url as string);
    if (event.type === 'delta') {
      answer += event.text as string;
      events.onText(event.text as string);
    }
    if (event.type === 'error') throw new ApiError(503, (event.code as string) ?? 'SERVICE_UNAVAILABLE', String(event.message));
    return event.type === 'done';
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (handle(line)) return answer.trim();
      }
    }
    handle(buffer);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'The answer was cut off');
  }
  return answer.trim();
}
