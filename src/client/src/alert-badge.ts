// Number of unseen alert matches, next to "Mis ayudas" in the header (task 3.3).
// Refreshed at start-up, on login/logout, every few minutes and after the user marks one as seen.
import { unseenMatchCount } from './api.ts';
import { getSession } from './session.ts';

export const BADGE_REFRESH_MS = 5 * 60 * 1000;

function link(): HTMLAnchorElement | null {
  return document.querySelector<HTMLAnchorElement>('.main-nav a[href="/mis-ayudas"]');
}

// Draws the counter (nothing when 0). The number is part of the link's name:
// "Mis ayudas, 3 novedades".
export function showAlertBadge(count: number): void {
  const nav = link();
  if (!nav) return;
  nav.querySelector('.nav-badge')?.remove();
  if (count <= 0) return;
  const badge = document.createElement('span');
  badge.className = 'nav-badge';
  const shown = count > 99 ? '99+' : String(count);
  badge.innerHTML = `<span aria-hidden="true">${shown}</span><span class="visually-hidden">, ${count} ${count === 1 ? 'novedad' : 'novedades'}</span>`;
  nav.append(badge);
}

export async function refreshAlertBadge(): Promise<void> {
  if (!getSession()) return showAlertBadge(0);
  try {
    showAlertBadge(await unseenMatchCount());
  } catch {
    // keep the last number: the counter is a hint, not worth an error message
  }
}
