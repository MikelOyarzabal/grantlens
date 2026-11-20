// View /mis-ayudas (logged-in users only). Task 2.7 adds the saved grants and deadlines.
// For now it loads the user through the gateway (GET /api/me), which checks the JWT.
import { errorMessage, getMe } from '../api.ts';
import { escapeHtml } from '../dom.ts';

export async function dashboardView(root: HTMLElement): Promise<void> {
  root.innerHTML = '<h1>Mis ayudas</h1><p aria-live="polite">Cargando…</p>';
  const status = root.querySelector('p')!;
  try {
    const me = await getMe();
    status.innerHTML = `Hola, <strong>${escapeHtml(me.name)}</strong>. Aquí verás las convocatorias que guardes y sus plazos.`;
  } catch (err) {
    status.textContent = errorMessage(err);
    status.classList.add('form-error');
  }
}
