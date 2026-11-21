// /componentes, only with `npm run dev`: every base component on one page, to review the
// design and to copy from in tasks 2.5-2.7. Not included in the production build.
import { emptyState, errorState, grantCard, loadingState, statusChip, type GrantCardData } from '../ui.ts';

const SAMPLE: GrantCardData[] = [
  {
    bdns_code: '942269',
    title: 'Becas de movilidad para estudiantes de máster en universidades europeas, curso 2026-2027',
    issuing_body: 'Ministerio de Ciencia, Innovación y Universidades',
    region: 'España',
    deadline: '2026-12-15',
    status: 'open',
    snippet:
      'Podrán solicitar estas ayudas los estudiantes matriculados en un máster oficial que realicen una estancia en una universidad de otro país europeo…',
  },
  {
    bdns_code: '938416',
    title: 'Ayudas al alquiler de vivienda para jóvenes',
    issuing_body: 'Departamento de Vivienda, Gobierno Vasco',
    region: 'País Vasco',
    deadline: null,
    status: 'unknown',
  },
];

export function componentsView(root: HTMLElement): void {
  root.innerHTML = `
    <header class="page-header">
      <h1>Componentes</h1>
      <p>Base visual de GrantLens (solo en desarrollo).</p>
    </header>
    <div class="stack" style="--stack-space: var(--space-7)">
      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Botones</h2>
        <div style="display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center">
          <button class="button" type="button">Principal</button>
          <button class="button button--secondary" type="button">Secundario</button>
          <button class="button button--small" type="button">Pequeño</button>
          <button class="button" type="button" disabled>Desactivado</button>
          <button class="button" type="button" aria-busy="true" disabled>Guardando…</button>
        </div>
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Estados de una convocatoria</h2>
        <p style="display:flex;flex-wrap:wrap;gap:var(--space-2)">
          ${statusChip('open')} ${statusChip('closed')} ${statusChip('unknown')} ${statusChip('cancelled')}
        </p>
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Campos</h2>
        <form class="form card" style="max-width:28rem" novalidate>
          <div class="field">
            <label class="field-label" for="demo-ok">Campo normal</label>
            <input class="input" id="demo-ok" placeholder="Escribe algo" aria-describedby="demo-ok-hint" />
            <p class="field-hint" id="demo-ok-hint">Texto de ayuda.</p>
            <p class="field-error" id="demo-ok-error"><span class="visually-hidden">Error: </span><span class="field-error-text"></span></p>
          </div>
          <div class="field">
            <label class="field-label" for="demo-bad">Campo con error</label>
            <input class="input" id="demo-bad" value="ane@" aria-invalid="true" aria-describedby="demo-bad-error" />
            <p class="field-error" id="demo-bad-error"><span class="visually-hidden">Error: </span><span class="field-error-text">Escribe un email válido, como nombre@ejemplo.com.</span></p>
          </div>
          <div class="field">
            <label class="field-label" for="demo-select">Desplegable <span class="field-optional">(opcional)</span></label>
            <select class="select" id="demo-select"><option>Todas las comunidades</option><option>País Vasco</option></select>
          </div>
          <div class="alert alert--error" role="note">Mensaje de error de todo el formulario.</div>
          <div class="alert alert--info" role="note">Mensaje informativo.</div>
        </form>
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Búsqueda</h2>
        <!-- <search> marks the search form and its filters (task 2.5) -->
        <search>
          <form class="form card" style="max-width:36rem" novalidate>
            <div class="field">
              <label class="field-label" for="demo-q">¿Qué ayuda buscas?</label>
              <input class="input" id="demo-q" type="search" placeholder="Soy estudiante de máster y quiero irme de Erasmus" />
            </div>
            <button class="button" type="button">Buscar</button>
          </form>
        </search>
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Tarjetas de resultado</h2>
        <ul class="card-list" role="list">
          ${SAMPLE.map((g, i) => `<li>${grantCard(g, i === 0 ? '<button class="button button--secondary button--small" type="button">Guardar</button>' : '')}</li>`).join('')}
        </ul>
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Cargando</h2>
        ${loadingState('Buscando convocatorias…', 2)}
        ${loadingState('Cargando…')}
      </section>

      <section class="stack" style="--stack-space: var(--space-4)">
        <h2>Vacío y error</h2>
        ${emptyState({
          title: 'No hemos encontrado convocatorias',
          text: 'Prueba con otras palabras o quita algún filtro.',
          actionsHtml: '<button class="button button--secondary" type="button">Quitar filtros</button>',
        })}
        ${errorState({
          title: 'No se ha podido completar la búsqueda',
          text: 'El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.',
          actionsHtml: '<button class="button" type="button">Reintentar</button>',
        })}
      </section>
    </div>`;
}
