// Alerts in the web client (task 3.3):
// - the "Avisarme de convocatorias nuevas como estas" button of the search results;
// - in Mis ayudas, "Novedades de tus alertas" (new grants not seen yet) and "Tus alertas"
//   (frequency, remove, and "Comprobar ahora" for the demo).
// The alerts are checked by users-service (src/alerts-job.js): daily or weekly, as each says.
import {
  ApiError,
  checkAlertsNow,
  createAlert,
  deleteAlert,
  errorMessage,
  listAlertMatches,
  listAlerts,
  markAllMatchesSeen,
  markMatchSeen,
  searchQueryString,
  updateAlert,
  type Alert,
  type AlertFilters,
  type AlertFrequency,
  type AlertMatch,
  type SearchParams,
} from '../api.ts';
import { refreshAlertBadge } from '../alert-badge.ts';
import { escapeHtml } from '../dom.ts';
import { BENEFICIARIES, NATIONAL } from '../filters.ts';
import { getSession } from '../session.ts';
import { errorState, formatDate } from '../ui.ts';

type Say = (message: string) => void;

const FREQUENCIES: Record<AlertFrequency, string> = { daily: 'Cada día', weekly: 'Cada semana' };

// Busy state that keeps the keyboard focus on the button (aria-disabled, not disabled).
function busy(button: HTMLElement, on: boolean): void {
  if (on) {
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');
  } else {
    button.removeAttribute('aria-disabled');
    button.removeAttribute('aria-busy');
  }
}

const isBusy = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true';

// Only the filters an alert keeps (the same as users-service accepts).
export function alertFilters(params: SearchParams): AlertFilters {
  const filters: AlertFilters = {};
  if (params.region) filters.region = params.region;
  if (params.beneficiary) filters.beneficiary = params.beneficiary;
  return filters;
}

export function filtersText(filters: AlertFilters): string {
  const parts = [];
  if (filters.region) parts.push(filters.region === NATIONAL ? 'Solo estatales' : filters.region);
  if (filters.beneficiary) {
    parts.push(BENEFICIARIES[filters.beneficiary as keyof typeof BENEFICIARIES] ?? filters.beneficiary);
  }
  return parts.length ? parts.join(' · ') : 'Sin filtros';
}

function sameAlert(alert: Alert, query: string, filters: AlertFilters): boolean {
  return (
    alert.query_text.trim().toLowerCase() === query.trim().toLowerCase() &&
    (alert.filters.region ?? '') === (filters.region ?? '') &&
    (alert.filters.beneficiary ?? '') === (filters.beneficiary ?? '')
  );
}

// ---------- In the search results ----------

// Without a session the button is a link to the login page, which comes back to this search.
export function alertOfferHtml(params: SearchParams, returnUrl: string): string {
  const label = 'Avisarme de convocatorias nuevas como estas';
  const action = getSession()
    ? `<button class="button button--secondary button--small" type="button" data-create-alert>${label}</button>`
    : `<a class="button button--secondary button--small" href="/login?next=${encodeURIComponent(returnUrl)}">${label}<span class="visually-hidden"> (tienes que entrar en tu cuenta)</span></a>`;
  return `<div class="alert-offer">
      ${action}
      <p class="alert-offer-hint" data-alert-feedback>Guarda esta búsqueda${params.region || params.beneficiary ? ' con sus filtros de comunidad y solicitante' : ''} y te avisaremos en Mis ayudas.</p>
      <p class="visually-hidden" role="status" data-alert-status></p>
    </div>`;
}

export function wireAlertOffer(container: HTMLElement, params: SearchParams): void {
  const button = container.querySelector<HTMLButtonElement>('[data-create-alert]');
  if (!button) return;
  const feedback = container.querySelector<HTMLElement>('[data-alert-feedback]')!;
  const status = container.querySelector<HTMLElement>('[data-alert-status]')!;
  const show = (text: string) => {
    feedback.textContent = text;
    status.textContent = text;
  };
  button.addEventListener('click', async () => {
    if (isBusy(button)) return;
    busy(button, true);
    const filters = alertFilters(params);
    try {
      const existing = (await listAlerts()).find((a) => sameAlert(a, params.q, filters));
      if (!existing) await createAlert(params.q, filters, 'weekly');
      // The button has done its job: it becomes a link to where the alert is.
      button.outerHTML = `<a class="button button--secondary button--small" href="/mis-ayudas">Ver mis alertas</a>`;
      container.querySelector<HTMLAnchorElement>('.alert-offer a')!.focus();
      show(
        existing
          ? 'Ya tenías una alerta para esta búsqueda.'
          : 'Alerta creada. Cada semana buscaremos convocatorias nuevas como estas y te avisaremos en Mis ayudas.',
      );
    } catch (err) {
      busy(button, false);
      show(`No se ha podido crear la alerta. ${errorMessage(err)}`);
    }
  });
}

// ---------- In Mis ayudas: "Novedades de tus alertas" ----------

function matchHtml(m: AlertMatch): string {
  const key = escapeHtml(m.id);
  return `<li class="news-item" data-match="${key}">
      <div class="news-info">
        <p class="news-title"><a id="match-${key}" href="/grants/${encodeURIComponent(m.grant_id)}">${escapeHtml(m.title_snapshot)}</a></p>
        <p class="news-meta">Por tu alerta «${escapeHtml(m.query_text)}» · Plazo: ${
          m.deadline_snapshot ? `<time datetime="${escapeHtml(m.deadline_snapshot)}">${formatDate(m.deadline_snapshot)}</time>` : 'sin fecha'
        }</p>
      </div>
      <button class="button button--secondary button--small" type="button" data-seen aria-describedby="match-${key}">Marcar como vista</button>
    </li>`;
}

export async function showNews(section: HTMLElement, say: Say, hasAlerts: boolean): Promise<void> {
  let matches: AlertMatch[];
  try {
    matches = await listAlertMatches(true);
  } catch (err) {
    section.innerHTML = `<h2 id="news-title">Novedades de tus alertas</h2>${errorState({
      title: 'No se han podido cargar las novedades',
      text: errorMessage(err),
      headingLevel: 3,
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    })}`;
    section.querySelector('[data-retry]')!.addEventListener('click', () => void showNews(section, say, hasAlerts));
    return;
  }

  const empty = hasAlerts
    ? 'No hay novedades. Cuando aparezcan convocatorias nuevas que encajen con tus alertas, las verás aquí.'
    : 'Todavía no tienes alertas. Haz una búsqueda y pulsa «Avisarme de convocatorias nuevas como estas».';
  section.innerHTML = `
    <div class="saved-header">
      <h2 id="news-title" tabindex="-1">Novedades de tus alertas</h2>
      ${matches.length > 1 ? '<button class="button button--secondary button--small" type="button" data-seen-all>Marcar todas como vistas</button>' : ''}
    </div>
    ${
      matches.length
        ? `<p class="section-intro">Convocatorias nuevas que encajan con tus alertas. Ábrelas y márcalas como vistas.</p>
           <ul class="news-list" role="list">${matches.map(matchHtml).join('')}</ul>`
        : `<p class="muted" data-news-empty>${empty}</p>`
    }`;

  // No news left: the list goes, the "nothing new" text comes, and the focus goes to the heading
  // (the button that had it is gone).
  const showEmpty = () => {
    section.querySelector('.news-list')?.remove();
    section.querySelector('.section-intro')?.remove();
    section.querySelector('[data-seen-all]')?.remove();
    section.insertAdjacentHTML('beforeend', `<p class="muted" data-news-empty>${empty}</p>`);
    section.querySelector<HTMLElement>('h2')!.focus();
  };

  const seenAll = section.querySelector<HTMLButtonElement>('[data-seen-all]');
  seenAll?.addEventListener('click', async () => {
    if (isBusy(seenAll)) return;
    busy(seenAll, true);
    try {
      await markAllMatchesSeen();
    } catch (err) {
      busy(seenAll, false);
      say(`No se han podido marcar como vistas. ${errorMessage(err)}`);
      return;
    }
    const count = section.querySelectorAll('.news-item').length;
    showEmpty();
    say(count === 1 ? '1 novedad marcada como vista.' : `${count} novedades marcadas como vistas.`);
    void refreshAlertBadge();
  });

  section.querySelectorAll<HTMLButtonElement>('[data-seen]').forEach((button) =>
    button.addEventListener('click', async () => {
      if (isBusy(button)) return;
      const item = button.closest<HTMLLIElement>('li')!;
      busy(button, true);
      try {
        await markMatchSeen(item.dataset.match!);
      } catch (err) {
        busy(button, false);
        say(`No se ha podido marcar como vista. ${errorMessage(err)}`);
        return;
      }
      // The focus goes to the next one (or the previous one, or the heading if none is left).
      const next = (item.nextElementSibling ?? item.previousElementSibling)?.querySelector<HTMLElement>('[data-seen]');
      item.remove();
      const left = section.querySelectorAll('.news-item').length;
      if (next) next.focus();
      else showEmpty();
      if (left === 1) section.querySelector('[data-seen-all]')?.remove(); // one left: its own button is enough
      say(left === 0 ? 'Marcada como vista. No quedan novedades.' : left === 1 ? 'Marcada como vista. Queda 1 novedad.' : `Marcada como vista. Quedan ${left} novedades.`);
      void refreshAlertBadge();
    }),
  );
}

// ---------- In Mis ayudas: "Tus alertas" ----------

function alertHtml(a: Alert): string {
  const key = escapeHtml(a.id);
  const search = `/?${searchQueryString({ q: a.query_text, ...a.filters })}`;
  const options = Object.entries(FREQUENCIES)
    .map(([value, label]) => `<option value="${value}"${value === a.frequency ? ' selected' : ''}>${label}</option>`)
    .join('');
  return `<li class="alert-card" data-alert="${key}">
      <div class="alert-info">
        <p class="alert-query"><a id="alert-${key}" href="${escapeHtml(search)}">«${escapeHtml(a.query_text)}»</a></p>
        <p class="news-meta">${escapeHtml(filtersText(a.filters))} · ${
          a.last_checked_at ? `Comprobada el ${formatDate(a.last_checked_at.slice(0, 10))}` : 'Aún no comprobada'
        }</p>
      </div>
      <div class="alert-controls">
        <div class="field field--inline">
          <label class="field-label" for="freq-${key}">Comprobar</label>
          <select class="select select--fit" id="freq-${key}" data-frequency>${options}</select>
        </div>
        <button class="button button--secondary button--small" type="button" data-remove-alert aria-describedby="alert-${key}">Quitar</button>
      </div>
    </li>`;
}

// `onChange`: the alerts changed (removed, or checked): the news section must be drawn again.
export async function showAlerts(
  section: HTMLElement,
  say: Say,
  onChange: (alerts: Alert[]) => Promise<void>,
): Promise<Alert[] | null> {
  let alerts: Alert[];
  try {
    alerts = await listAlerts();
  } catch (err) {
    section.innerHTML = `<h2 id="alerts-title">Tus alertas</h2>${errorState({
      title: 'No se han podido cargar tus alertas',
      text: errorMessage(err),
      headingLevel: 3,
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    })}`;
    section.querySelector('[data-retry]')!.addEventListener('click', () => void showAlerts(section, say, onChange));
    return null;
  }

  section.innerHTML = `
    <div class="saved-header">
      <h2 id="alerts-title" tabindex="-1">Tus alertas</h2>
      ${alerts.length ? '<button class="button button--secondary button--small" type="button" data-check>Comprobar ahora</button>' : ''}
    </div>
    ${
      alerts.length
        ? `<p class="section-intro">Se comprueban solas, cada día o cada semana. «Comprobar ahora» busca novedades al momento.</p>
           <ul class="alert-list" role="list">${alerts.map(alertHtml).join('')}</ul>`
        : '<p class="muted">No tienes alertas. Puedes crearlas desde los resultados de una búsqueda.</p>'
    }`;

  const byId = (li: HTMLElement) => alerts.find((a) => a.id === li.dataset.alert)!;

  section.querySelectorAll<HTMLSelectElement>('[data-frequency]').forEach((select) => {
    let last = 0; // only the answer to the last change is used (arrow keys send one per step)
    select.addEventListener('change', async () => {
      const alert = byId(select.closest<HTMLElement>('li')!);
      const frequency = select.value as AlertFrequency;
      const change = ++last;
      try {
        const updated = await updateAlert(alert.id, frequency);
        if (change !== last) return;
        alert.frequency = updated.frequency;
        say(`Alerta «${alert.query_text}»: se comprobará ${frequency === 'daily' ? 'cada día' : 'cada semana'}.`);
      } catch (err) {
        if (change !== last) return;
        select.value = alert.frequency;
        say(`No se ha podido cambiar la frecuencia. ${errorMessage(err)}`);
      }
    });
  });

  section.querySelectorAll<HTMLButtonElement>('[data-remove-alert]').forEach((button) =>
    button.addEventListener('click', async () => {
      if (isBusy(button)) return;
      const item = button.closest<HTMLLIElement>('li')!;
      const alert = byId(item);
      busy(button, true);
      try {
        await deleteAlert(alert.id);
      } catch (err) {
        busy(button, false);
        say(`No se ha podido quitar la alerta. ${errorMessage(err)}`);
        return;
      }
      say(`Alerta «${alert.query_text}» quitada, con sus novedades.`);
      const left = await showAlerts(section, say, onChange);
      section.querySelector<HTMLElement>('h2')!.focus();
      await onChange(left ?? []);
      void refreshAlertBadge(); // its matches went with it
    }),
  );

  const check = section.querySelector<HTMLButtonElement>('[data-check]');
  check?.addEventListener('click', async () => {
    if (isBusy(check)) return;
    busy(check, true);
    check.textContent = 'Comprobando…';
    try {
      const { checked, new_matches } = await checkAlertsNow();
      say(
        `${checked === 1 ? 'Comprobada 1 alerta' : `Comprobadas ${checked} alertas`}: ${
          new_matches === 0 ? 'ninguna convocatoria nueva' : new_matches === 1 ? '1 convocatoria nueva' : `${new_matches} convocatorias nuevas`
        }.`,
      );
      const now = await showAlerts(section, say, onChange);
      section.querySelector<HTMLElement>('[data-check]')?.focus();
      await onChange(now ?? alerts);
      void refreshAlertBadge();
    } catch (err) {
      busy(check, false);
      check.textContent = 'Comprobar ahora';
      say(
        err instanceof ApiError && err.code === 'CHECK_IN_PROGRESS'
          ? errorMessage(err)
          : `No se han podido comprobar las alertas. ${errorMessage(err)}`,
      );
    }
  });

  return alerts;
}
