// Entry point of the SPA: the pages of the app and the session part of the header.
import './style.css';
import { BADGE_REFRESH_MS, refreshAlertBadge } from './alert-badge.ts';
import { navigate, startRouter, type Route } from './router.ts';
import { clearSession, getSession, onSessionChange } from './session.ts';
import { dashboardView } from './views/dashboard.ts';
import { detailView } from './views/detail.ts';
import { loginView } from './views/login.ts';
import { profileView } from './views/profile.ts';
import { searchView } from './views/search.ts';
import { emptyState } from './ui.ts';

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: searchView },
  { path: '/grants/:code', title: 'Convocatoria', view: detailView },
  { path: '/mis-ayudas', title: 'Mis ayudas', view: dashboardView, auth: true },
  { path: '/mi-perfil', title: 'Mi perfil', view: profileView, auth: true },
  { path: '/login', title: 'Entrar', view: loginView('login') },
  { path: '/registro', title: 'Crear cuenta', view: loginView('register') },
];

// Showcase of the base components, only in development (`npm run dev`): Vite removes this
// branch, and the file it loads, from the production build.
if (import.meta.env.DEV) {
  routes.push({
    path: '/componentes',
    title: 'Componentes',
    view: async (root) => (await import('./views/components.ts')).componentsView(root),
  });
}

const notFound: Route = {
  path: '*',
  title: 'Página no encontrada',
  view: (root) => {
    root.innerHTML = emptyState({
      title: 'Página no encontrada',
      text: 'La dirección no existe o ha cambiado.',
      headingLevel: 1,
      actionsHtml: '<a class="button" href="/">Ir a la búsqueda</a>',
    });
  },
};

// "Entrar · Crear cuenta", or the user's name and "Salir".
function renderSessionNav(container: HTMLElement): void {
  const session = getSession();
  container.replaceChildren();
  if (!session) {
    container.innerHTML =
      '<a class="button button--on-dark button--small" href="/login">Entrar</a>' +
      '<a class="button button--light button--small" href="/registro">Crear cuenta</a>';
    return;
  }
  const name = document.createElement('span');
  name.className = 'user-name';
  name.textContent = session.user.name;
  const logout = document.createElement('button');
  logout.type = 'button';
  logout.className = 'button button--on-dark button--small';
  logout.textContent = 'Salir';
  logout.addEventListener('click', () => {
    clearSession();
    navigate('/');
  });
  container.append(name, logout);
}

const sessionNav = document.querySelector<HTMLElement>('#session-nav')!;
renderSessionNav(sessionNav);
// Login, logout, or a token the gateway refused (api.ts ends the session on a 401).
onSessionChange(() => {
  renderSessionNav(sessionNav);
  void refreshAlertBadge();
});

// Counter of new alert matches next to "Mis ayudas" (task 3.3).
void refreshAlertBadge();
setInterval(() => void refreshAlertBadge(), BADGE_REFRESH_MS);

void startRouter({ routes, root: document.querySelector<HTMLElement>('#app')!, notFound });
