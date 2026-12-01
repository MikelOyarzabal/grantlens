// HTML of the shared components (styles in styles/components.css), for the views of
// tasks 2.5-2.7. Every function escapes the text it gets, so API data is safe to pass.
import { escapeHtml } from './dom.ts';

export type GrantStatus = 'open' | 'closed' | 'unknown' | 'cancelled';

const STATUS_LABELS: Record<GrantStatus, string> = {
  open: 'Abierta',
  closed: 'Cerrada',
  unknown: 'Plazo sin fecha',
  cancelled: 'Anulada',
};

export function statusChip(status: GrantStatus): string {
  return `<span class="chip chip--${status}">${STATUS_LABELS[status]}</span>`;
}

// "15 nov 2026": dates from the API are "YYYY-MM-DD" and must not move with the time zone.
export function formatDate(isoDate: string | null): string {
  if (!isoDate) return 'Sin fecha';
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day)))
    .replace('.', '');
}

const ICONS = {
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
  inbox:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13h4l2 3h4l2-3h4"/><path d="M5.5 5h13L21 13v6H3v-6z"/></svg>',
  alert:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>',
};

// Loading: a spinner, or `cards` placeholder cards (for result lists). It is a <progress>
// without a value ("busy"), not a live region: a passing "Cargando…" should not interrupt
// a screen reader; the result (or its error) is what gets announced.
export function loadingState(message = 'Cargando…', cards = 0): string {
  const label = escapeHtml(message);
  if (cards > 0) {
    const card =
      '<div class="skeleton" aria-hidden="true"><div class="skeleton-line skeleton-line--title"></div><div class="skeleton-line"></div><div class="skeleton-line skeleton-line--short"></div></div>';
    return `<div class="card-list"><progress class="visually-hidden" aria-label="${label}"></progress>${card.repeat(cards)}</div>`;
  }
  return `<div class="state"><progress class="spinner" aria-label="${label}"></progress><p class="state-text">${label}</p></div>`;
}

export interface StateOptions {
  title: string;
  headingLevel?: 1 | 2 | 3; // 1 when the state is the whole page (e.g. "not found")
  text?: string;
  actionsHtml?: string; // buttons or links, already built
}

// Nothing to show (no results, no saved grants yet...).
export function emptyState(
  { title, text, actionsHtml, headingLevel = 2 }: StateOptions,
  icon: 'search' | 'inbox' = 'search',
): string {
  return `<div class="state">
    <div class="state-icon">${ICONS[icon]}</div>
    <h${headingLevel} class="state-title">${escapeHtml(title)}</h${headingLevel}>
    ${text ? `<p class="state-text">${escapeHtml(text)}</p>` : ''}
    ${actionsHtml ? `<div class="state-actions">${actionsHtml}</div>` : ''}
  </div>`;
}

// Something failed: role="alert" so screen readers announce it. Add a "Reintentar" button
// with actionsHtml when the view can try again.
export function errorState({ title, text, actionsHtml, headingLevel = 2 }: StateOptions): string {
  return `<div class="state state--error" role="alert">
    <div class="state-icon">${ICONS.alert}</div>
    <h${headingLevel} class="state-title">${escapeHtml(title)}</h${headingLevel}>
    ${text ? `<p class="state-text">${escapeHtml(text)}</p>` : ''}
    ${actionsHtml ? `<div class="state-actions">${actionsHtml}</div>` : ''}
  </div>`;
}

export interface GrantCardData {
  bdns_code: string;
  title: string;
  issuing_body: string | null;
  region: string | null;
  deadline: string | null;
  status: GrantStatus;
  snippet?: string;
  variant_count?: number;
  reason?: string; // why it is recommended ("Convocatorias para ti")
}

// "y 1 más de la misma convocatoria" / "y 3 más…" (task 4.6).
export function variantsNote(count: number): string {
  return `y ${count} más de la misma convocatoria`;
}

// A grant in a list. The title link covers the whole card; `actionsHtml` (e.g. "Guardar")
// stays clickable on top of it. The title comes before the status in the HTML (CSS shows
// the status row above it).
// lowRelevance: an approximate search result (task 4.2), marked with words, not only color.
export function grantCard(grant: GrantCardData, actionsHtml = '', { lowRelevance = false } = {}): string {
  return `<article class="grant-card">
    <header class="grant-card-header">
      <h3 class="grant-card-title">
        <a class="grant-card-link" href="/grants/${encodeURIComponent(grant.bdns_code)}">${escapeHtml(grant.title)}</a>
      </h3>
      <div class="grant-card-top">
        ${statusChip(grant.status)}
        ${lowRelevance ? '<span class="chip chip--low-relevance">Poco relevante</span>' : ''}
        <span class="grant-card-body">BDNS ${escapeHtml(grant.bdns_code)}</span>
      </div>
    </header>
    ${grant.reason ? `<p class="grant-card-reason">${escapeHtml(grant.reason)}</p>` : ''}
    ${grant.issuing_body ? `<p class="grant-card-body">${escapeHtml(grant.issuing_body)}</p>` : ''}
    ${grant.snippet ? `<p class="grant-card-snippet">${escapeHtml(grant.snippet)}</p>` : ''}
    <dl class="grant-card-meta">
      <div><dt>Ámbito:</dt><dd>${escapeHtml(grant.region ?? 'No especificado')}</dd></div>
      <div><dt>Plazo:</dt><dd>${formatDate(grant.deadline)}</dd></div>
    </dl>
    ${grant.variant_count ? `<p class="grant-card-variants">${variantsNote(grant.variant_count)}</p>` : ''}
    ${actionsHtml ? `<footer class="grant-card-actions">${actionsHtml}</footer>` : ''}
  </article>`;
}
