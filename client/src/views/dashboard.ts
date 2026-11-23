// View /mis-ayudas (task 2.7, logged-in users only): the new grants found by the user's
// alerts (task 3.3, views/alerts.ts), the saved grants with their status and notes, the
// deadlines of the next 30 days, and the alerts themselves. Everything shown comes from the copy
// kept by users-service (title_snapshot, deadline_snapshot), so a grant that is no longer
// in grants-db still appears.
import {
  deleteFavorite,
  errorMessage,
  listFavorites,
  restoreFavorite,
  updateFavorite,
  type Favorite,
  type FavoriteStatus,
} from '../api.ts';
import { escapeHtml } from '../dom.ts';
import type { ViewContext } from '../router.ts';
import { getSession } from '../session.ts';
import { emptyState, errorState, formatDate, loadingState } from '../ui.ts';
import { showAlerts, showNews } from './alerts.ts';
import { statusMessenger } from './detail.ts';

export const FAVORITE_STATUSES: Record<FavoriteStatus, string> = {
  interested: 'Interesada',
  applying: 'Solicitando',
  applied: 'Solicitada',
  discarded: 'Descartada',
};

export const UPCOMING_DAYS = 30; // "Próximos plazos": deadlines from today to 30 days ahead
export const SOON_DAYS = 7; // marked when fewer than 7 days are left

// Already applied or discarded: their deadline no longer matters to the user.
const NOT_UPCOMING: FavoriteStatus[] = ['applied', 'discarded'];

function isFavoriteStatus(value: string | null): value is FavoriteStatus {
  return value !== null && value in FAVORITE_STATUSES;
}

// Today as "YYYY-MM-DD" in the user's time zone (the deadlines are calendar days).
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Whole days from `today` to `isoDate` (negative if it has passed).
export function daysUntil(isoDate: string, today: string): number {
  const utc = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(isoDate) - utc(today)) / 86_400_000);
}

// The saved grants whose deadline is between today and UPCOMING_DAYS ahead, closest first.
export function upcomingDeadlines(favorites: Favorite[], today: string): Favorite[] {
  return favorites
    .filter((f) => {
      if (!f.deadline_snapshot || NOT_UPCOMING.includes(f.status)) return false;
      const days = daysUntil(f.deadline_snapshot, today);
      return days >= 0 && days <= UPCOMING_DAYS;
    })
    .sort((a, b) => a.deadline_snapshot!.localeCompare(b.deadline_snapshot!));
}

export function whenText(days: number): string {
  if (days === 0) return 'Termina hoy';
  if (days === 1) return 'Termina mañana';
  return `Termina en ${days} días`;
}

// Text, not only colour, says that it is close.
const SOON_BADGE = '<span class="soon-badge">Menos de 7 días</span>';

function dateHtml(isoDate: string): string {
  return `<time datetime="${escapeHtml(isoDate)}">${formatDate(isoDate)}</time>`;
}

function grantLink(f: Favorite, id = ''): string {
  return `<a ${id ? `id="${id}" ` : ''}href="/grants/${encodeURIComponent(f.grant_id)}">${escapeHtml(f.title_snapshot)}</a>`;
}

function upcomingHtml(favorites: Favorite[], today: string): string {
  const upcoming = upcomingDeadlines(favorites, today);
  if (upcoming.length === 0) {
    return '<p class="muted">Ninguna de tus convocatorias termina en los próximos 30 días.</p>';
  }
  return `<ol class="deadline-list" role="list">
    ${upcoming
      .map((f) => {
        const days = daysUntil(f.deadline_snapshot!, today);
        const soon = days < SOON_DAYS;
        return `<li class="deadline-item${soon ? ' deadline-item--soon' : ''}">
          <p class="deadline-date">${dateHtml(f.deadline_snapshot!)}</p>
          <div class="deadline-info">
            <p class="deadline-title">${grantLink(f)}</p>
            <p class="deadline-when">${whenText(days)}${soon ? ` ${SOON_BADGE}` : ''}</p>
          </div>
        </li>`;
      })
      .join('')}
  </ol>`;
}

function deadlineCell(f: Favorite, today: string): string {
  if (!f.deadline_snapshot) return 'Sin fecha';
  const days = daysUntil(f.deadline_snapshot, today);
  if (days < 0) return `${dateHtml(f.deadline_snapshot)} <span class="muted">(vencido)</span>`;
  return `${dateHtml(f.deadline_snapshot)}${days < SOON_DAYS ? ` ${SOON_BADGE}` : ''}`;
}

// One saved grant. The ids make each label and button belong to its own card; the title
// describes the "Quitar" button, so a screen reader says which grant it removes.
function favoriteHtml(f: Favorite, today: string): string {
  const key = escapeHtml(f.id);
  const options = Object.entries(FAVORITE_STATUSES)
    .map(([value, label]) => `<option value="${value}"${value === f.status ? ' selected' : ''}>${label}</option>`)
    .join('');
  return `<article class="favorite-card" aria-labelledby="fav-${key}">
    <h3 class="favorite-title">${grantLink(f, `fav-${key}`)}</h3>
    <dl class="grant-card-meta">
      <div><dt>Plazo:</dt><dd>${deadlineCell(f, today)}</dd></div>
      <div><dt>BDNS:</dt><dd>${escapeHtml(f.grant_id)}</dd></div>
      <div><dt>Guardada:</dt><dd>${formatDate(f.saved_at.slice(0, 10))}</dd></div>
    </dl>
    <div class="favorite-controls">
      <div class="field">
        <label class="field-label" for="status-${key}">Estado</label>
        <select class="select select--fit" id="status-${key}" data-status>${options}</select>
      </div>
      <button class="button button--secondary button--small" type="button" data-remove aria-describedby="fav-${key}">Quitar</button>
    </div>
    <form class="notes-form" data-notes>
      <label class="field-label" for="notes-${key}">Notas <span class="field-optional">(solo las ves tú)</span></label>
      <textarea class="input textarea" id="notes-${key}" name="notes" maxlength="2000" rows="2">${escapeHtml(f.notes ?? '')}</textarea>
      <div class="notes-actions">
        <button class="button button--secondary button--small" type="submit">Guardar notas</button>
        <p class="favorite-feedback" data-feedback></p>
      </div>
    </form>
  </article>`;
}

// Shown in place of a removed grant until the filter changes or the page reloads.
function removedHtml(f: Favorite): string {
  const key = escapeHtml(f.id);
  return `<div class="removed-notice">
    <p id="removed-${key}">Has quitado «${escapeHtml(f.title_snapshot)}» de Mis ayudas.</p>
    <button class="button button--secondary button--small" type="button" data-undo aria-describedby="removed-${key}">Deshacer</button>
  </div>`;
}

const NO_FAVORITES = () =>
  emptyState(
    {
      title: 'Aún no has guardado ninguna convocatoria',
      text: 'Cuando encuentres una que te interese, pulsa «Guardar» y aparecerá aquí con su plazo.',
      actionsHtml: '<a class="button" href="/">Buscar ayudas</a>',
    },
    'inbox',
  );

export async function dashboardView(root: HTMLElement, { query }: ViewContext): Promise<void> {
  const name = getSession()?.user.name;
  // The announcer is in the page from the start: a live region must exist before it changes.
  root.innerHTML = `
    <header class="page-header">
      <h1>Mis ayudas</h1>
      <p>${name ? `Hola, ${escapeHtml(name)}. ` : ''}Las convocatorias que has guardado, sus plazos y en qué punto estás con cada una.</p>
    </header>
    <p class="visually-hidden" role="status" data-announcer></p>
    <section class="dashboard-section" aria-labelledby="news-title" data-news>${loadingState('Cargando las novedades…')}</section>
    <div class="dashboard-body">${loadingState('Cargando tus convocatorias…')}</div>
    <section class="dashboard-section" aria-labelledby="alerts-title" data-alerts></section>`;
  const body = root.querySelector<HTMLElement>('.dashboard-body')!;
  const news = root.querySelector<HTMLElement>('[data-news]')!;
  const alerts = root.querySelector<HTMLElement>('[data-alerts]')!;
  const say = statusMessenger(root.querySelector<HTMLElement>('[data-announcer]')!);
  const initialFilter = query.get('estado');
  // Saved grants and alerts load at the same time; each part shows its own error.
  const drawNews = (list: unknown[]) => showNews(news, say, list.length > 0);
  await Promise.all([
    load(body, say, isFavoriteStatus(initialFilter) ? initialFilter : ''),
    showAlerts(alerts, say, drawNews).then((list) => drawNews(list ?? [])),
  ]);
}

async function load(body: HTMLElement, say: (m: string) => void, filter: FavoriteStatus | ''): Promise<void> {
  let favorites: Favorite[];
  try {
    favorites = await listFavorites();
  } catch (err) {
    body.innerHTML = errorState({
      title: 'No se han podido cargar tus convocatorias',
      text: errorMessage(err),
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    });
    body.querySelector('[data-retry]')!.addEventListener('click', () => {
      body.innerHTML = loadingState('Cargando tus convocatorias…');
      void load(body, say, filter);
    });
    return;
  }
  if (favorites.length === 0) {
    body.innerHTML = NO_FAVORITES();
    return;
  }
  showDashboard(body, favorites, say, filter);
}

function showDashboard(
  body: HTMLElement,
  favorites: Favorite[],
  say: (m: string) => void,
  initialFilter: FavoriteStatus | '',
): void {
  const today = todayIso();
  body.innerHTML = `
    <section class="dashboard-section" aria-labelledby="upcoming-title">
      <h2 id="upcoming-title">Próximos plazos</h2>
      <p class="section-intro">Las que terminan en los próximos 30 días, sin contar las solicitadas ni las descartadas.</p>
      <div data-upcoming></div>
    </section>
    <section class="dashboard-section" aria-labelledby="saved-title">
      <div class="saved-header">
        <h2 id="saved-title">Guardadas</h2>
        <div class="field field--inline">
          <label class="field-label" for="status-filter">Mostrar</label>
          <select class="select select--fit" id="status-filter" data-filter></select>
        </div>
      </div>
      <ul class="favorite-list" role="list" data-list></ul>
      <div data-list-empty></div>
    </section>`;

  const upcoming = body.querySelector<HTMLElement>('[data-upcoming]')!;
  const filterSelect = body.querySelector<HTMLSelectElement>('[data-filter]')!;
  const list = body.querySelector<HTMLUListElement>('[data-list]')!;
  const listEmpty = body.querySelector<HTMLElement>('[data-list-empty]')!;
  let filter: FavoriteStatus | '' = initialFilter;

  const drawUpcoming = () => (upcoming.innerHTML = upcomingHtml(favorites, today));

  // The options say how many there are of each status.
  const drawFilterOptions = () => {
    const count = (s: FavoriteStatus) => favorites.filter((f) => f.status === s).length;
    filterSelect.innerHTML =
      `<option value="">Todas (${favorites.length})</option>` +
      Object.entries(FAVORITE_STATUSES)
        .map(([value, label]) => `<option value="${value}">${label} (${count(value as FavoriteStatus)})</option>`)
        .join('');
    filterSelect.value = filter;
  };

  // Hides the cards that do not match, without rebuilding them (unsaved notes stay).
  // A card whose status was just changed keeps its place until the filter changes again,
  // so it does not disappear from under the keyboard focus.
  const applyFilter = () => {
    let shown = 0;
    for (const item of list.querySelectorAll<HTMLLIElement>('li[data-id]')) {
      const fav = favorites.find((f) => f.id === item.dataset.id);
      item.hidden = Boolean(filter && fav && fav.status !== filter);
      if (!item.hidden) shown += 1;
    }
    if (favorites.length === 0) listEmpty.innerHTML = NO_FAVORITES();
    else if (shown === 0 && filter) {
      listEmpty.innerHTML = `<div class="state state--compact">
        <p class="state-text">No tienes convocatorias con el estado «${FAVORITE_STATUSES[filter]}».</p>
        <div class="state-actions"><button class="button button--secondary" type="button" data-show-all>Mostrar todas</button></div>
      </div>`;
      listEmpty.querySelector('[data-show-all]')!.addEventListener('click', () => {
        setFilter('');
        filterSelect.focus();
      });
    } else listEmpty.innerHTML = '';
    return shown;
  };

  const setFilter = (value: FavoriteStatus | '') => {
    filter = value;
    filterSelect.value = value;
    // Removed-grant notices go: the list now shows another selection.
    list.querySelectorAll('li.favorite--removed').forEach((li) => li.remove());
    const url = new URL(location.href);
    if (value) url.searchParams.set('estado', value);
    else url.searchParams.delete('estado');
    history.replaceState(history.state, '', url); // reload keeps the filter; Back is not filled with filters
    const shown = applyFilter();
    // One announcement for the whole change, naming the result; the focus stays on the filter.
    say(
      value
        ? `${shown} ${shown === 1 ? 'convocatoria' : 'convocatorias'} con el estado «${FAVORITE_STATUSES[value]}».`
        : `Todas tus convocatorias guardadas: ${favorites.length}.`,
    );
  };

  const buildItem = (f: Favorite): HTMLLIElement => {
    const li = document.createElement('li');
    li.className = 'favorite';
    li.dataset.id = f.id;
    li.innerHTML = favoriteHtml(f, today);
    wireItem(li);
    return li;
  };

  const current = (li: HTMLLIElement) => favorites.find((f) => f.id === li.dataset.id)!;
  const replaceFavorite = (updated: Favorite) => {
    const i = favorites.findIndex((f) => f.id === updated.id);
    if (i >= 0) favorites[i] = updated;
  };

  const wireItem = (li: HTMLLIElement) => {
    const statusSelect = li.querySelector<HTMLSelectElement>('[data-status]')!;
    const notesForm = li.querySelector<HTMLFormElement>('[data-notes]')!;
    const notes = notesForm.querySelector<HTMLTextAreaElement>('textarea')!;
    const notesButton = notesForm.querySelector<HTMLButtonElement>('button')!;
    const feedback = li.querySelector<HTMLElement>('[data-feedback]')!;
    // Visible next to the controls; the announcer says the same to screen readers.
    const show = (text: string, error = false) => {
      feedback.textContent = text;
      feedback.classList.toggle('favorite-feedback--error', error);
    };

    // With the arrow keys on a closed select, each step is a "change" (one PATCH each):
    // only the answer to the last one is used, so an older one cannot overwrite it.
    let lastChange = 0;
    statusSelect.addEventListener('change', async () => {
      const before = current(li);
      const status = statusSelect.value as FavoriteStatus;
      const change = ++lastChange;
      try {
        const updated = await updateFavorite(before.id, { status });
        if (change !== lastChange) return;
        replaceFavorite(updated);
        show('Estado guardado.');
        say(`Estado cambiado a «${FAVORITE_STATUSES[status]}».`);
        drawUpcoming();
        drawFilterOptions();
      } catch (err) {
        if (change !== lastChange) return;
        statusSelect.value = before.status; // back to what is really saved
        show(`No se ha guardado el estado. ${errorMessage(err)}`, true);
        say(`No se ha guardado el estado. ${errorMessage(err)}`);
      }
    });

    notes.addEventListener('input', () => {
      const saved = current(li).notes ?? '';
      show(notes.value === saved ? '' : 'Cambios sin guardar.');
    });

    notesForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      // aria-disabled, not disabled: the button keeps the keyboard focus while saving.
      if (notesButton.getAttribute('aria-disabled') === 'true') return;
      notesButton.setAttribute('aria-disabled', 'true');
      notesButton.setAttribute('aria-busy', 'true');
      const text = notes.value.trim();
      try {
        const updated = await updateFavorite(current(li).id, { notes: text || null });
        replaceFavorite(updated);
        notes.value = updated.notes ?? '';
        show('Notas guardadas.');
        say('Notas guardadas.');
      } catch (err) {
        show(`No se han guardado las notas. ${errorMessage(err)}`, true);
        say(`No se han guardado las notas. ${errorMessage(err)}`);
      } finally {
        notesButton.removeAttribute('aria-disabled');
        notesButton.removeAttribute('aria-busy');
      }
    });

    li.querySelector<HTMLButtonElement>('[data-remove]')!.addEventListener('click', async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      if (button.getAttribute('aria-disabled') === 'true') return;
      button.setAttribute('aria-disabled', 'true');
      button.setAttribute('aria-busy', 'true');
      const removed = current(li);
      try {
        await deleteFavorite(removed.id);
      } catch (err) {
        button.removeAttribute('aria-disabled');
        button.removeAttribute('aria-busy');
        show(`No se ha podido quitar. ${errorMessage(err)}`, true);
        say(`No se ha podido quitar. ${errorMessage(err)}`);
        return;
      }
      favorites.splice(favorites.indexOf(removed), 1);
      // The card becomes a notice with "Deshacer", which gets the focus (the button that
      // had it is gone). The notice text describes the button, so it is read with it.
      li.className = 'favorite favorite--removed';
      delete li.dataset.id;
      li.innerHTML = removedHtml(removed);
      li.querySelector<HTMLButtonElement>('[data-undo]')!.addEventListener('click', () => void undo(li, removed));
      li.querySelector<HTMLButtonElement>('[data-undo]')!.focus();
      drawUpcoming();
      drawFilterOptions();
      applyFilter();
    });
  };

  const undo = async (li: HTMLLIElement, removed: Favorite) => {
    const button = li.querySelector<HTMLButtonElement>('[data-undo]')!;
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');
    let restored: Favorite;
    try {
      restored = await restoreFavorite(removed);
    } catch (err) {
      button.removeAttribute('aria-disabled');
      button.removeAttribute('aria-busy');
      say(`No se ha podido recuperar. ${errorMessage(err)}`);
      return;
    }
    favorites.push(restored);
    favorites.sort(byDeadline);
    const item = buildItem(restored);
    li.replaceWith(item);
    item.querySelector<HTMLAnchorElement>('.favorite-title a')!.focus();
    say('Recuperada en Mis ayudas.');
    drawUpcoming();
    drawFilterOptions();
    applyFilter();
  };

  list.append(...favorites.map(buildItem));
  drawUpcoming();
  drawFilterOptions();
  applyFilter();
  filterSelect.addEventListener('change', () => setFilter(filterSelect.value as FavoriteStatus | ''));
}

// The order of GET /favorites: closest deadline first, no date at the end.
function byDeadline(a: Favorite, b: Favorite): number {
  if (a.deadline_snapshot === b.deadline_snapshot) return 0;
  if (!a.deadline_snapshot) return 1;
  if (!b.deadline_snapshot) return -1;
  return a.deadline_snapshot.localeCompare(b.deadline_snapshot);
}
