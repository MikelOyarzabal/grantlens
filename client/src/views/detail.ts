// View /grants/:code (task 2.6): everything about one grant, the official links and
// the "Guardar" button, and the AI summary (task 3.2) when the ingestion has written one.
import {
  ApiError,
  deleteFavorite,
  errorMessage,
  getGrant,
  isNotFound,
  listFavorites,
  saveFavorite,
  type Favorite,
  type GrantDetail,
} from '../api.ts';
import { escapeHtml } from '../dom.ts';
import { BENEFICIARIES } from '../filters.ts';
import type { ViewContext } from '../router.ts';
import { getSession } from '../session.ts';
import { emptyState, errorState, formatDate, loadingState, statusChip } from '../ui.ts';
import type { GrantVariant } from '../api.ts';
import { assistantAvailable, assistantHtml, wireAssistant } from './assistant.ts';

// The last search, so "Volver a los resultados" goes back to it (saved by the search view).
const LAST_SEARCH_KEY = 'grantlens.lastSearch';

export function rememberSearch(url: string): void {
  try {
    sessionStorage.setItem(LAST_SEARCH_KEY, url);
  } catch {
    // storage blocked: the back link goes to the search page
  }
}

function lastSearch(): string | null {
  try {
    const url = sessionStorage.getItem(LAST_SEARCH_KEY);
    return url?.startsWith('/?') ? url : null;
  } catch {
    return null;
  }
}

// Longer extracts start folded (some are tens of thousands of characters).
export const LONG_EXTRACT = 1200;

// useGrouping 'always': es-ES leaves out the thousands point in 4-digit numbers ("5000 €").
const money = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
  useGrouping: 'always',
});

// The save status message is cleared after this time, so the next one is a fresh update.
export const STATUS_CLEAR_MS = 2000;

// Writes a message in a role="status" element and clears it after STATUS_CLEAR_MS.
// VoiceOver does not read a message identical to the one before it, so a repeated message
// gets a no-break space at the end (invisible, but a different text).
export function statusMessenger(status: HTMLElement): (message: string) => void {
  let last = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (message) => {
    const text = message === last ? `${message}\u00A0` : message;
    last = text;
    status.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(() => {
      status.textContent = '';
      last = '';
    }, STATUS_CLEAR_MS);
  };
}

export function formatBudget(amount: number | null): string {
  return amount === null ? 'No especificado' : money.format(amount);
}

function beneficiaryLabel(type: string): string {
  return type in BENEFICIARIES ? BENEFICIARIES[type as keyof typeof BENEFICIARIES] : 'Sin especificar';
}

function dateHtml(isoDate: string): string {
  return `<time datetime="${escapeHtml(isoDate)}">${formatDate(isoDate)}</time>`;
}

function deadlineHtml(grant: GrantDetail): string {
  if (grant.deadline) return dateHtml(grant.deadline);
  return escapeHtml(grant.deadline_text ?? 'No especificado');
}

// An external link: same tab (the user decides), with its destination said in the text.
function externalLink(href: string, text: string, className: string): string {
  return `<a class="${className}" href="${escapeHtml(href)}" rel="noopener noreferrer">${text}<span class="visually-hidden"> (sitio externo)</span><svg class="icon-external" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M9 3h4v4M13 3 7 9M11 9.5V13H3V5h3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`;
}

function backLink(): string {
  const last = lastSearch();
  return `<p class="back-link-row"><a class="back-link" href="${escapeHtml(last ?? '/')}">${last ? 'Volver a los resultados' : 'Ir a la búsqueda'}</a></p>`;
}

function fact(label: string, value: string): string {
  return `<div class="fact"><dt>${label}</dt><dd>${value}</dd></div>`;
}

function extractHtml(extract: string): string {
  const text = `<div class="extract-text">${escapeHtml(extract)}</div>`;
  if (extract.length <= LONG_EXTRACT) return text;
  const words = extract.trim().split(/\s+/).length.toLocaleString('es-ES');
  return `<details class="extract">
      <summary>Leer el extracto completo <span class="extract-size">(${words} palabras)</span></summary>
      ${text}
    </details>`;
}

// The summary is five lines "- Qué es: …" (common/llm/prompts.py). Each becomes a row of a
// <dl>; a text in any other shape is shown as it is.
export function parseSummary(text: string): { label: string; value: string }[] | null {
  const rows = text
    .split('\n')
    .map((line) => /^\s*[-•*]\s*([^:]{2,30}):\s*(.+)$/.exec(line))
    .filter((match) => match !== null)
    .map((match) => ({ label: match[1].trim(), value: match[2].trim() }));
  return rows.length > 0 ? rows : null;
}

// "ollama:qwen3:8b" -> "qwen3:8b": the model, without the provider.
function modelName(label: string | null): string | null {
  if (!label) return null;
  const [, ...model] = label.split(':');
  return model.length ? model.join(':') : label;
}

// The AI summary, labelled as such in words (not only by its colour) and next to its heading,
// so it is read first; with the model and the date, and a reminder to check the official call.
function aiSummaryHtml(summary: string, model: string | null, at: string | null): string {
  const rows = parseSummary(summary);
  const body = rows
    ? `<dl class="ai-summary-list">${rows
        .map((r) => `<div class="ai-summary-row"><dt>${escapeHtml(r.label)}</dt><dd>${escapeHtml(r.value)}</dd></div>`)
        .join('')}</dl>`
    : `<div class="ai-summary-text">${escapeHtml(summary)}</div>`;
  const name = modelName(model);
  const made = [name ? `con el modelo ${escapeHtml(name)}` : '', at ? `el ${dateHtml(at.slice(0, 10))}` : ''].filter(
    Boolean,
  );
  return `<section class="ai-summary" aria-labelledby="ai-summary-title">
      <div class="ai-summary-head">
        <h2 id="ai-summary-title">Resumen</h2>
        <p class="ai-badge">Resumen generado por IA</p>
      </div>
      ${body}
      <p class="ai-note">Generado automáticamente a partir del texto oficial${made.length ? ' ' + made.join(' ') : ''}. Puede contener errores: comprueba siempre los datos en la convocatoria oficial.</p>
    </section>`;
}

function detailHtml(grant: GrantDetail): string {
  const cancelled = grant.status === 'cancelled';
  const beneficiaries = grant.beneficiary_types.length
    ? grant.beneficiary_types.map(beneficiaryLabel).join(', ')
    : 'No especificado';

  return `
    ${backLink()}
    <header class="detail-header">
      <p class="detail-meta">${statusChip(grant.status)} <span>BDNS ${escapeHtml(grant.bdns_code)}</span></p>
      <h1 class="detail-title" tabindex="-1">${escapeHtml(grant.title)}</h1>
      ${grant.issuing_body ? `<p class="detail-body">${escapeHtml(grant.issuing_body)}</p>` : ''}
      ${
        // Static warning, right after the title: no role="alert" (it is there from the start).
        cancelled
          ? `<div class="alert alert--error alert--page">
              <p><strong>Esta convocatoria ha sido anulada.</strong> Ya no se puede solicitar; consulta la convocatoria oficial para ver los detalles.</p>
            </div>`
          : ''
      }
      <div class="detail-actions">
        <div class="save-slot"></div>
        ${externalLink(grant.source_url, 'Ver convocatoria oficial', 'button button--secondary')}
        ${grant.application_url && !cancelled ? externalLink(grant.application_url, 'Solicitar en la sede electrónica', 'button') : ''}
      </div>
    </header>

    <div class="detail-layout">
      <section class="card detail-facts">
        <h2>Datos clave</h2>
        <dl class="facts">
          ${fact('Plazo de solicitud', deadlineHtml(grant))}
          ${grant.open_date ? fact('Inicio del plazo', dateHtml(grant.open_date)) : ''}
          ${fact('Presupuesto total', formatBudget(grant.budget_eur))}
          ${fact('Ámbito', escapeHtml(grant.region ?? 'No especificado'))}
          ${fact('Quién puede solicitarla', escapeHtml(beneficiaries))}
        </dl>
      </section>

      <div class="detail-main stack" style="--stack-space: var(--space-6)">
        ${
          grant.ai_summary ? aiSummaryHtml(grant.ai_summary, grant.ai_summary_model, grant.ai_summary_at) : ''
        }
        ${
          // Task 3.5: only for grants with an official text (extract or PDF) to answer from.
          assistantAvailable(grant) ? assistantHtml(grant) : ''
        }
        ${grant.variants?.length ? variantsHtml(grant.variants) : ''}
        ${
          grant.purpose
            ? `<section>
                <h2>Finalidad</h2>
                <p>${escapeHtml(grant.purpose)}</p>
              </section>`
            : ''
        }
        ${
          grant.regulatory_bases
            ? `<section>
                <h2>Bases reguladoras</h2>
                <p>${escapeHtml(grant.regulatory_bases)}</p>
                ${grant.regulatory_bases_url ? `<p>${externalLink(grant.regulatory_bases_url, 'Ver las bases reguladoras', 'link-external')}</p>` : ''}
              </section>`
            : ''
        }
        <section>
          <h2>Extracto oficial</h2>
          ${
            grant.extract
              ? extractHtml(grant.extract)
              : '<p class="muted">La BDNS todavía no ha publicado el extracto de esta convocatoria. Puedes consultar sus documentos en la convocatoria oficial.</p>'
          }
        </section>
      </div>
    </div>`;
}

// Task 4.6: the other grants of the same call (the search lists only the best one).
function variantsHtml(variants: GrantVariant[]): string {
  const n = variants.length;
  return `<section aria-labelledby="variants-title">
      <h2 id="variants-title">Más de la misma convocatoria</h2>
      <p>El mismo organismo ha registrado esta convocatoria ${n === 1 ? 'otra vez' : `${n} veces más`} en la BDNS, con el mismo texto oficial (por ejemplo, una por línea o por régimen de ayudas). Comprueba cuál te corresponde:</p>
      <ul class="variant-list" role="list">
        ${variants
          .map(
            (v) => `<li class="variant-item">
              <a href="/grants/${encodeURIComponent(v.bdns_code)}">${escapeHtml(v.title)}</a>
              <span class="variant-meta">${statusChip(v.status)} ${v.deadline ? `<span>Plazo: ${formatDate(v.deadline)}</span>` : ''} <span>BDNS ${escapeHtml(v.bdns_code)}</span></span>
            </li>`,
          )
          .join('')}
      </ul>
    </section>`;
}

// "Guardar" / "Guardada" for logged-in users; a link to the login page, which comes back
// here, for the others. The visible text says the state, so there is no aria-pressed (the
// guide: one or the other); a hidden part says what pressing does. The result is said in
// a status message next to the button.
async function setUpSaveButton(slot: HTMLElement, grant: GrantDetail): Promise<void> {
  const loginLink = () => {
    const next = encodeURIComponent(`/grants/${grant.bdns_code}`);
    slot.innerHTML = `<a class="button button--secondary" href="/login?next=${next}">Guardar<span class="visually-hidden"> (tienes que entrar en tu cuenta)</span></a>`;
  };
  if (!getSession()) return loginLink();

  let saved: Favorite | undefined;
  try {
    saved = (await listFavorites()).find((f) => f.grant_id === grant.bdns_code);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return loginLink(); // session ended
    slot.innerHTML = '';
    return; // the rest of the page still works
  }

  slot.innerHTML = `<button class="button button--secondary save-button" type="button"></button>
    <span class="save-status visually-hidden" role="status"></span>`;
  const button = slot.querySelector<HTMLButtonElement>('button')!;
  const say = statusMessenger(slot.querySelector<HTMLElement>('.save-status')!);
  const draw = () => {
    button.classList.toggle('save-button--saved', Boolean(saved));
    button.innerHTML = saved
      ? 'Guardada<span class="visually-hidden">, pulsa para quitarla de Mis ayudas</span>'
      : 'Guardar<span class="visually-hidden"> en Mis ayudas</span>';
  };
  draw();

  button.addEventListener('click', async () => {
    // aria-disabled, not disabled, while waiting: the button keeps the keyboard focus.
    if (button.getAttribute('aria-disabled') === 'true') return;
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');
    try {
      if (saved) {
        await deleteFavorite(saved.id);
        saved = undefined;
        say('Quitada de Mis ayudas.');
      } else {
        saved = await saveFavorite(grant);
        say('Guardada en Mis ayudas.');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_SAVED') {
        saved = (await listFavorites().catch(() => [])).find((f) => f.grant_id === grant.bdns_code);
      } else {
        say(errorMessage(err));
      }
    } finally {
      button.removeAttribute('aria-disabled');
      button.removeAttribute('aria-busy');
      draw();
    }
  });
}

// A BDNS code is a number (the API answers 422 to anything else): checked here, so a
// mistyped link is "not found" without asking the API.
const BDNS_CODE = /^\d{1,10}$/;

function showNotFound(root: HTMLElement): void {
  document.title = 'Convocatoria no encontrada · GrantLens';
  root.innerHTML = `${backLink()}${emptyState({
    title: 'Convocatoria no encontrada',
    text: 'No hay ninguna convocatoria con ese código. Puede que el enlace esté mal o que la convocatoria ya no esté en GrantLens.',
    actionsHtml: '<a class="button" href="/">Ir a la búsqueda</a>',
    headingLevel: 1,
  })}`;
}

export async function detailView(root: HTMLElement, context: ViewContext): Promise<void> {
  const { code } = context.params;
  if (!BDNS_CODE.test(code)) return showNotFound(root);

  root.innerHTML = loadingState('Cargando la convocatoria…');
  let grant: GrantDetail;
  try {
    grant = await getGrant(code);
  } catch (err) {
    // "Not found" only for a real 404 NOT_FOUND. A service that is restarting (503) or a
    // network error is not a missing grant: say so, and offer to try again.
    if (isNotFound(err)) return showNotFound(root);
    document.title = 'No se ha podido cargar la convocatoria · GrantLens';
    root.innerHTML = `${backLink()}${errorState({
      title: 'No se ha podido cargar la convocatoria',
      text: errorMessage(err),
      headingLevel: 1,
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    })}`;
    root.querySelector('[data-retry]')!.addEventListener('click', () => {
      // The retry button goes away: give the focus back to <main>, so the title gets it
      // when the grant loads (below), as after a navigation.
      root.closest<HTMLElement>('main')?.focus();
      void detailView(root, context);
    });
    return;
  }

  document.title = `${grant.title} · GrantLens`;
  root.innerHTML = detailHtml(grant);
  const assistantSection = root.querySelector<HTMLElement>('.assistant');
  if (assistantSection) wireAssistant(assistantSection, grant);
  // The router put the focus on <main>; once the data is here, move it to the title (only
  // if the user has not moved it meanwhile).
  if (document.activeElement === root.closest('main')) root.querySelector<HTMLElement>('h1')!.focus();
  await setUpSaveButton(root.querySelector<HTMLElement>('.save-slot')!, grant);
}
