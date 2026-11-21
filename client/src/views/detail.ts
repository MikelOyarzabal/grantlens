// View /grants/:code (one grant). Task 2.6 fills it with the grant's data.
import { escapeHtml } from '../dom.ts';
import type { ViewContext } from '../router.ts';
import { emptyState } from '../ui.ts';

export function detailView(root: HTMLElement, { params }: ViewContext): void {
  root.innerHTML = `
    <header class="page-header"><h1>Convocatoria ${escapeHtml(params.code)}</h1></header>
    ${emptyState({ title: 'El detalle de la convocatoria llega en la próxima versión' })}`;
}
