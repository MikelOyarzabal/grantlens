// "Convocatorias para ti": the section of the home page with the grants of the user's profile
// (GET /api/me/recommendations). Only with a session; the profile is edited in /mi-perfil.
import { errorMessage, getRecommendations, type RecommendationsResponse } from '../api.ts';
import { emptyState, errorState, grantCard, loadingState } from '../ui.ts';

const PROFILE_LINK = '<a class="button button--secondary" href="/mi-perfil">Revisar mi perfil</a>';

// Without a region in the profile only grants of the State are recommended: say so, and how
// to see the others.
const NATIONAL_ONLY_NOTE =
  '<p class="alert alert--info">Como tu perfil no tiene comunidad autónoma, solo ves convocatorias estatales. ' +
  '<a href="/mi-perfil">Añade tu comunidad</a> para ver también las de tu zona.</p>';

export function forYouBody(response: RecommendationsResponse): string {
  if (response.status === 'empty_profile') {
    return emptyState(
      {
        title: 'Cuéntanos qué te interesa',
        text: 'Elige tus intereses en tu perfil y aquí verás las convocatorias abiertas que mejor encajan contigo.',
        headingLevel: 3,
        actionsHtml: '<a class="button" href="/mi-perfil">Completar mi perfil</a>',
      },
      'inbox',
    );
  }
  const note = response.national_only ? NATIONAL_ONLY_NOTE : '';
  if (response.status === 'no_clear_results' || response.recommendations.length === 0) {
    return (
      note +
      emptyState({
        title: 'Ahora no hay convocatorias claras para tu perfil',
        text:
          'Ninguna convocatoria abierta se parece lo suficiente a tus intereses. Prueba a añadir otros ' +
          'intereses, o describe tu situación en el buscador.',
        headingLevel: 3,
        actionsHtml: PROFILE_LINK,
      })
    );
  }
  return `${note}
    <ul class="card-list" role="list">
      ${response.recommendations.map((g) => `<li>${grantCard(g)}</li>`).join('')}
    </ul>`;
}

export function forYouSection(container: HTMLElement): Promise<void> {
  container.innerHTML = `
    <section class="for-you" aria-labelledby="for-you-title">
      <div class="results-header">
        <h2 id="for-you-title">Convocatorias para ti</h2>
        <a href="/mi-perfil">Editar mi perfil</a>
      </div>
      <div class="for-you-body"></div>
    </section>`;
  return load(container.querySelector<HTMLElement>('.for-you-body')!);
}

async function load(body: HTMLElement): Promise<void> {
  body.innerHTML = loadingState('Buscando convocatorias para ti…', 2);
  try {
    body.innerHTML = forYouBody(await getRecommendations());
  } catch (err) {
    body.innerHTML = errorState({
      title: 'No se han podido cargar tus recomendaciones',
      text: errorMessage(err),
      headingLevel: 3,
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    });
    body.querySelector('[data-retry]')!.addEventListener('click', () => void load(body));
  }
}
