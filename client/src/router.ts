// A small client-side router on the History API: real URLs (/grants/939853), no "#".
// Links to the app's own pages are handled here without reloading the page.
import { getSession } from './session.ts';

export interface ViewContext {
  params: Record<string, string>; // from the path, e.g. { code: '939853' } for /grants/:code
  query: URLSearchParams;
}

// A view draws a page inside `root`. It can be async (to load data first).
export type View = (root: HTMLElement, context: ViewContext) => void | Promise<void>;

export interface Route {
  path: string; // '/grants/:code'
  title: string;
  view: View;
  auth?: boolean; // only for logged-in users: the others go to /login first
}

export interface Match {
  route: Route;
  params: Record<string, string>;
}

export function matchRoute(routes: Route[], pathname: string): Match | null {
  const parts = pathname.replace(/\/+$/, '').split('/');
  for (const route of routes) {
    const pattern = route.path.replace(/\/+$/, '').split('/');
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    const ok = pattern.every((segment, i) => {
      if (segment.startsWith(':')) {
        if (!parts[i]) return false;
        params[segment.slice(1)] = decodeURIComponent(parts[i]);
        return true;
      }
      return segment === parts[i];
    });
    if (ok) return { route, params };
  }
  return null;
}

let routes: Route[] = [];
let root: HTMLElement;
let notFound: Route;
let firstRender = true;
let listening = false;

export function navigate(to: string, { replace = false } = {}): void {
  if (replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  void render();
}

// Draws the current URL again (e.g. after logging out on a page that needs a session).
export function refresh(): Promise<void> {
  return render();
}

async function render(): Promise<void> {
  const { pathname, search } = location;
  const match = matchRoute(routes, pathname) ?? { route: notFound, params: {} };

  if (match.route.auth && !getSession()) {
    navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
    return;
  }

  document.title = `${match.route.title} · GrantLens`;
  markCurrentLinks(pathname);

  // Each page gets its own element: if the user moves on while a view is still loading,
  // the old view keeps writing into an element that is no longer on the page.
  const page = document.createElement('div');
  page.className = 'page';
  let drawn: void | Promise<void> = undefined;
  // Runs the view only until its first `await` (e.g. while it shows "Cargando…").
  const swap = () => {
    root.replaceChildren(page);
    drawn = match.route.view(page, { params: match.params, query: new URLSearchParams(search) });
  };

  if (firstRender || !canAnimate()) {
    swap();
  } else {
    // View Transition: the browser cross-fades from the old page to the new one
    // (::view-transition-*(page) in styles/base.css). Only <main> changes, not the header.
    await document.startViewTransition(swap).updateCallbackDone.catch(() => undefined);
  }
  if (!firstRender) root.focus(); // screen readers: announce the new page, like a page load
  firstRender = false;

  await drawn;
}

// Browsers without View Transitions (and tests, in jsdom) just swap the page.
function canAnimate(): boolean {
  return (
    typeof document.startViewTransition === 'function' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

function markCurrentLinks(pathname: string): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('nav a[href]')) {
    if (link.pathname === pathname) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

// Clicks on <a href="/..."> of the app: change the URL without reloading the page.
function onClick(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // new tab...
  const link = (event.target as Element | null)?.closest('a');
  if (!link || link.target || link.hasAttribute('download')) return;
  if (link.origin !== location.origin || link.pathname.startsWith('/api/')) return;
  event.preventDefault();
  // A link to a part of this page ("Saltar al contenido" → #app): move the focus there.
  // Left to the browser, the new #hash would fire popstate and draw the page again.
  if (link.hash && link.pathname === location.pathname && link.search === location.search) {
    const target = document.getElementById(decodeURIComponent(link.hash.slice(1)));
    if (target) {
      if (!target.matches('a[href], button, input, select, textarea, [tabindex]')) target.tabIndex = -1;
      target.focus(); // also scrolls to it
    }
    return;
  }
  if (link.pathname + link.search !== location.pathname + location.search) {
    navigate(link.pathname + link.search);
  }
}

export function startRouter(options: { routes: Route[]; root: HTMLElement; notFound: Route }): Promise<void> {
  ({ routes, root, notFound } = options);
  firstRender = true;
  if (!listening) {
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', () => void render());
    listening = true;
  }
  return render();
}
