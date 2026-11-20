// View /grants/:code (one grant). Task 2.6 fills it with the grant's data.
import type { ViewContext } from '../router.ts';
import { escapeHtml } from '../dom.ts';

export function detailView(root: HTMLElement, { params }: ViewContext): void {
  root.innerHTML = `
    <h1>Convocatoria ${escapeHtml(params.code)}</h1>
    <p class="placeholder">El detalle de la convocatoria llega en la próxima versión.</p>`;
}
