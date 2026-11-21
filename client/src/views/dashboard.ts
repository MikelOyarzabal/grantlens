// View /mis-ayudas (logged-in users only). Task 2.7 adds the saved grants and deadlines.
// For now it loads the user through the gateway (GET /api/me), which checks the JWT.
import { errorMessage, getMe } from '../api.ts';
import { escapeHtml } from '../dom.ts';
import { emptyState, errorState, loadingState } from '../ui.ts';

export async function dashboardView(root: HTMLElement): Promise<void> {
  root.innerHTML = `
    <header class="page-header"><h1>Mis ayudas</h1></header>
    <div class="dashboard-body">${loadingState('Cargando tus datos…')}</div>`;
  const body = root.querySelector<HTMLElement>('.dashboard-body')!;
  try {
    const me = await getMe();
    root.querySelector('.page-header')!.insertAdjacentHTML(
      'beforeend',
      `<p>Hola, ${escapeHtml(me.name)}. Aquí verás las convocatorias que guardes y sus plazos.</p>`,
    );
    body.innerHTML = emptyState(
      {
        title: 'Todavía no has guardado ninguna convocatoria',
        text: 'Cuando encuentres una que te interese, pulsa «Guardar» y aparecerá aquí.',
        actionsHtml: '<a class="button" href="/">Buscar ayudas</a>',
      },
      'inbox',
    );
  } catch (err) {
    body.innerHTML = errorState({ title: 'No se han podido cargar tus datos', text: errorMessage(err) });
  }
}
