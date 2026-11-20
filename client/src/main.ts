// Entry point of the SPA: the pages of the app and the session part of the header.
import './style.css';
import { navigate, startRouter, type Route } from './router.ts';
import { clearSession, getSession, onSessionChange } from './session.ts';
import { dashboardView } from './views/dashboard.ts';
import { detailView } from './views/detail.ts';
import { loginView } from './views/login.ts';
import { searchView } from './views/search.ts';

const routes: Route[] = [
  { path: '/', title: 'Buscar', view: searchView },
  { path: '/grants/:code', title: 'Convocatoria', view: detailView },
  { path: '/mis-ayudas', title: 'Mis ayudas', view: dashboardView, auth: true },
  { path: '/login', title: 'Entrar', view: loginView('login') },
  { path: '/registro', title: 'Crear cuenta', view: loginView('register') },
];

const notFound: Route = {
  path: '*',
  title: 'Página no encontrada',
  view: (root) => {
    root.innerHTML = '<h1>Página no encontrada</h1><p><a href="/">Volver a la búsqueda</a></p>';
  },
};

// "Entrar · Crear cuenta", or the user's name and "Salir".
function renderSessionNav(container: HTMLElement): void {
  const session = getSession();
  container.replaceChildren();
  if (!session) {
    container.innerHTML = '<a href="/login">Entrar</a> <a class="button button-small" href="/registro">Crear cuenta</a>';
    return;
  }
  const name = document.createElement('span');
  name.className = 'user-name';
  name.textContent = session.user.name;
  const logout = document.createElement('button');
  logout.type = 'button';
  logout.className = 'link-button';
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
onSessionChange(() => renderSessionNav(sessionNav));

void startRouter({ routes, root: document.querySelector<HTMLElement>('#app')!, notFound });
