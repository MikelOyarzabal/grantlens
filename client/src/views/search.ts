// View / (search). Task 2.5 adds the search box, the filters and the results.
import { emptyState } from '../ui.ts';

export function searchView(root: HTMLElement): void {
  root.innerHTML = `
    <section class="hero">
      <p class="eyebrow">Ayudas, becas y subvenciones públicas</p>
      <h1>Encuentra las convocatorias que encajan contigo</h1>
      <p>Describe tu situación con tus palabras y GrantLens busca entre las convocatorias abiertas de toda España, con un resumen claro de cada una.</p>
    </section>
    ${emptyState({
      title: 'La búsqueda llega en la próxima versión',
      text: 'Mientras tanto, puedes crear tu cuenta para guardar convocatorias y recibir avisos.',
      actionsHtml: '<a class="button" href="/registro">Crear cuenta</a>',
    })}`;
}
