// View / (search). Task 2.5 adds the search box, the filters and the results.
export function searchView(root: HTMLElement): void {
  root.innerHTML = `
    <section class="hero">
      <h1>Encuentra ayudas, becas y subvenciones</h1>
      <p>Describe tu situación con tus palabras y GrantLens te muestra las convocatorias públicas que mejor encajan.</p>
      <p class="placeholder">La búsqueda llega en la próxima versión.</p>
    </section>`;
}
