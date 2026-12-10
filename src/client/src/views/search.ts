// View / (task 2.5): describe your situation, filter, and get the grants that fit.
// The search lives in the URL (/?q=...&region=...), so the back button, reloading and
// sharing a link all work: submitting the form navigates to the new URL and the router
// draws this view again, which runs the search.
import { errorMessage, searchGrants, searchQueryString, type SearchParams, type SearchResponse } from '../api.ts';
import { escapeHtml } from '../dom.ts';
import { BENEFICIARIES, isBeneficiary, isRegion, NATIONAL, REGIONS } from '../filters.ts';
import { alertOfferHtml, wireAlertOffer } from './alerts.ts';
import { FormChecker } from '../forms.ts';
import { rememberSearch } from './detail.ts';
import { navigate, type ViewContext } from '../router.ts';
import { getSession } from '../session.ts';
import { forYouSection } from './recommendations.ts';
import { emptyState, errorState, grantCard, loadingState } from '../ui.ts';

export const PAGE_SIZE = 10;
export const MAX_RESULTS = 50; // the API's limit

const EXAMPLES = [
  'Soy estudiante de máster y quiero irme de Erasmus',
  'ayudas al emprendimiento juvenil en Andalucía',
  'Ayudas al alquiler de vivienda para jóvenes',
  'Subvenciones para una asociación cultural',
];

// The search in the URL, keeping only valid values (a hand-edited URL must not reach the
// API as a 422).
export function paramsFromQuery(query: URLSearchParams): SearchParams | null {
  const q = (query.get('q') ?? '').trim();
  if (q.length < 2) return null;
  const params: SearchParams = { q: q.slice(0, 500) };
  const region = query.get('region');
  if (isRegion(region)) params.region = region!;
  const beneficiary = query.get('beneficiary');
  if (isBeneficiary(beneficiary)) params.beneficiary = beneficiary;
  const deadline = query.get('deadline_after');
  if (deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline)) params.deadline_after = deadline;
  if (query.get('include_closed') === 'true') params.include_closed = true;
  const limit = Number(query.get('limit'));
  if (Number.isInteger(limit) && limit > PAGE_SIZE) params.limit = Math.min(limit, MAX_RESULTS);
  if (query.get('approximate') === 'true') params.approximate = true;
  return params;
}

// The app URL of a search (the opposite of paramsFromQuery): the same parameters as the
// API, without the default limit.
export function searchUrl(params: SearchParams): string {
  const limit = params.limit && params.limit > PAGE_SIZE ? params.limit : undefined;
  return `/?${searchQueryString({ ...params, limit })}`;
}

function hasFilters(params: SearchParams): boolean {
  return Boolean(params.region || params.beneficiary || params.deadline_after || params.include_closed);
}

function option(value: string, label: string, selected: string | undefined): string {
  return `<option value="${escapeHtml(value)}"${value === (selected ?? '') ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function formHtml(params: SearchParams | null): string {
  const p = params ?? { q: '' };
  return `
    <search class="search-panel">
      <form class="search-form" novalidate>
        <div class="field">
          <label class="field-label" for="q">Describe tu situación o lo que buscas</label>
          <div class="search-row">
            <input class="input input--large" id="q" name="q" type="search" required minlength="2" maxlength="500"
              autocomplete="off" enterkeyhint="search" value="${escapeHtml(p.q)}"
              placeholder="Por ejemplo: soy estudiante de máster en Bilbao y quiero irme de Erasmus" />
            <button class="button button--large" type="submit">Buscar</button>
          </div>
          <p class="field-error" id="q-error"><span class="visually-hidden">Error: </span><span class="field-error-text"></span></p>
        </div>

        <details class="filters"${hasFilters(p) ? ' open' : ''}>
          <summary>Filtros${hasFilters(p) ? ' <span class="filters-count">activos</span>' : ''}</summary>
          <div class="filters-grid">
            <div class="field">
              <label class="field-label" for="region">Comunidad autónoma</label>
              <select class="select" id="region" name="region" aria-describedby="region-hint">
                ${option('', 'Todas', p.region)}
                ${REGIONS.map((r) => option(r, r, p.region)).join('')}
                ${option(NATIONAL, 'Solo convocatorias estatales', p.region)}
              </select>
              <p class="field-hint" id="region-hint">Incluye también las convocatorias estatales.</p>
            </div>
            <div class="field">
              <label class="field-label" for="beneficiary">¿Quién la solicita?</label>
              <select class="select" id="beneficiary" name="beneficiary">
                ${option('', 'Cualquiera', p.beneficiary)}
                ${Object.entries(BENEFICIARIES).map(([v, label]) => option(v, label, p.beneficiary)).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label" for="deadline_after">Con el plazo abierto el día</label>
              <input class="input" id="deadline_after" name="deadline_after" type="date"
                value="${escapeHtml(p.deadline_after ?? '')}" aria-describedby="deadline-hint" />
              <p class="field-hint" id="deadline-hint">También salen las que no tienen fecha de plazo.</p>
            </div>
            <div class="field field--check">
              <input class="checkbox" id="include_closed" name="include_closed" type="checkbox"${p.include_closed ? ' checked' : ''} />
              <label for="include_closed">Incluir convocatorias ya cerradas</label>
            </div>
          </div>
        </details>
      </form>
    </search>`;
}

function examplesHtml(): string {
  return `
    <section class="examples" aria-labelledby="examples-title">
      <h2 id="examples-title" class="examples-title">Prueba con un ejemplo</h2>
      <ul class="example-list" role="list">
        ${EXAMPLES.map((q) => `<li><a class="example-link" href="${escapeHtml(searchUrl({ q }))}">${escapeHtml(q)}</a></li>`).join('')}
      </ul>
    </section>`;
}

function summaryText(response: SearchResponse, params: SearchParams): string {
  const count = response.results.length;
  if (count === 0 && response.approximate_available) return 'No hay resultados claros para esta búsqueda.';
  if (count === 0) return 'No hay convocatorias para esta búsqueda.';
  if (response.approximate) {
    return count === 1 ? '1 resultado aproximado, poco relevante.' : `${count} resultados aproximados, poco relevantes.`;
  }
  const filters = hasFilters(params) ? ' con los filtros elegidos' : '';
  return count === 1
    ? `1 convocatoria${filters}, ordenada por relevancia.`
    : `${count} convocatorias${filters}, ordenadas por relevancia.`;
}

export function searchView(root: HTMLElement, { query }: ViewContext): Promise<void> | void {
  const params = paramsFromQuery(query);

  root.innerHTML = `
    <section class="hero${params ? ' hero--compact' : ''}">
      <p class="eyebrow">Ayudas, becas y subvenciones públicas</p>
      <h1>Encuentra las convocatorias que encajan contigo</h1>
      ${params ? '' : '<p>Describe tu situación con tus palabras y GrantLens busca entre las convocatorias de toda España, con un resumen claro de cada una.</p>'}
    </section>
    ${formHtml(params)}
    <div class="search-results"></div>`;

  const form = root.querySelector<HTMLFormElement>('.search-form')!;
  const q = root.querySelector<HTMLInputElement>('#q')!;
  const checker = new FormChecker().add(q, {
    required: 'Escribe qué buscas.',
    minLength: [2, 'Escribe al menos 2 caracteres.'],
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!checker.check()) return;
    const data = new FormData(form);
    navigate(
      searchUrl({
        q: q.value.trim(),
        region: String(data.get('region') ?? ''),
        beneficiary: String(data.get('beneficiary') ?? ''),
        deadline_after: String(data.get('deadline_after') ?? ''),
        include_closed: data.get('include_closed') === 'on',
      }),
    );
  });

  const results = root.querySelector<HTMLElement>('.search-results')!;
  if (params) rememberSearch(searchUrl(params)); // for "Volver a los resultados"
  if (!params) {
    // The home page: the grants of the profile first (with a session), then the examples.
    results.innerHTML = `${getSession() ? '<div class="for-you-slot"></div>' : ''}${examplesHtml()}`;
    const slot = results.querySelector<HTMLElement>('.for-you-slot');
    return slot ? forYouSection(slot) : undefined;
  }
  return runSearch(results, params);
}

async function runSearch(container: HTMLElement, params: SearchParams): Promise<void> {
  container.innerHTML = loadingState('Buscando convocatorias…', 3);
  let response: SearchResponse;
  try {
    response = await searchGrants({ ...params, limit: params.limit ?? PAGE_SIZE });
  } catch (err) {
    container.innerHTML = errorState({
      title: 'No se ha podido completar la búsqueda',
      text: errorMessage(err),
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    });
    container.querySelector('[data-retry]')!.addEventListener('click', () => void runSearch(container, params));
    return;
  }
  showResults(container, params, response);
}

// No result reached the minimum score (task 4.2): say so, and offer the closest ones anyway.
function unclearState(params: SearchParams): string {
  const withoutFilters = hasFilters(params)
    ? `<a class="button button--secondary" href="${escapeHtml(searchUrl({ q: params.q }))}">Buscar sin filtros</a>`
    : '';
  return emptyState({
    title: 'No hay resultados claros para tu búsqueda',
    text:
      'Ninguna convocatoria se parece lo suficiente a lo que has escrito. Prueba a describir tu situación ' +
      'con otras palabras (por ejemplo, qué quieres hacer y quién eres), o mira las más parecidas.',
    actionsHtml: `<button class="button" type="button" data-approximate>Ver resultados aproximados</button>${withoutFilters}`,
  });
}

function showResults(container: HTMLElement, params: SearchParams, response: SearchResponse, focusFrom = -1): void {
  const found = response.results;
  const limit = params.limit ?? PAGE_SIZE;
  // The API returns at most `limit`: if it filled them, there may be more.
  const mayHaveMore = found.length === limit && limit < MAX_RESULTS;
  // No clear results: an alert "como estas" would have nothing to be like. It comes back with
  // the approximate results, which the user chose to see.
  const unclear = found.length === 0 && response.approximate_available;

  const body =
    unclear
      ? unclearState(params)
      : found.length === 0
      ? emptyState({
          title: 'No hemos encontrado convocatorias',
          text: hasFilters(params)
            ? 'Prueba a quitar algún filtro o a describir tu situación con otras palabras.'
            : 'Prueba a describir tu situación con otras palabras o de forma más general.',
          actionsHtml: hasFilters(params)
            ? `<a class="button button--secondary" href="${escapeHtml(searchUrl({ q: params.q }))}">Buscar sin filtros</a>`
            : '',
        })
      : `${
          response.approximate
            ? '<p class="alert alert--info results-approximate">Ninguna convocatoria encaja claramente con tu búsqueda. Estas son las más parecidas, pero probablemente no te sirvan.</p>'
            : ''
        }
        <ul class="card-list" role="list">
          ${found.map((g) => `<li>${grantCard(g, '', { lowRelevance: response.approximate })}</li>`).join('')}
        </ul>
        ${mayHaveMore ? '<div class="results-more"><button class="button button--secondary" type="button" data-more>Mostrar más resultados</button></div>' : ''}`;

  // role="status": the number of results is announced when they arrive.
  container.innerHTML = `
    <section class="results" aria-labelledby="results-title">
      <div class="results-header">
        <h2 id="results-title">Resultados</h2>
        <p class="results-summary" role="status">${escapeHtml(summaryText(response, params))}</p>
      </div>
      ${unclear ? '' : alertOfferHtml(params, searchUrl(params))}
      ${body}
    </section>`;
  wireAlertOffer(container, params);

  if (focusFrom >= 0) {
    // After "Mostrar más": the keyboard focus goes to the first new result.
    container.querySelectorAll<HTMLAnchorElement>('.grant-card-link')[focusFrom]?.focus();
  }

  // "Ver resultados aproximados": the same search, also below the minimum score. The button
  // disappears, so the focus goes to the first result (as after "Mostrar más").
  container.querySelector('[data-approximate]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Cargando…';
    const approximate = { ...params, approximate: true };
    try {
      const next = await searchGrants({ ...approximate, limit: approximate.limit ?? PAGE_SIZE });
      history.replaceState(null, '', searchUrl(approximate)); // a reload keeps them
      rememberSearch(searchUrl(approximate));
      showResults(container, approximate, next, 0);
    } catch (err) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Ver resultados aproximados';
      button.insertAdjacentHTML('afterend', `<p class="alert alert--error" role="alert">${escapeHtml(errorMessage(err))}</p>`);
    }
  });

  container.querySelector('[data-more]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Cargando…';
    const more = { ...params, limit: Math.min(limit + PAGE_SIZE, MAX_RESULTS) };
    try {
      const next = await searchGrants(more);
      history.replaceState(null, '', searchUrl(more)); // a reload keeps the longer list
      rememberSearch(searchUrl(more));
      showResults(container, more, next, found.length);
    } catch (err) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Mostrar más resultados';
      button.insertAdjacentHTML('afterend', `<p class="alert alert--error" role="alert">${escapeHtml(errorMessage(err))}</p>`);
    }
  });
}
