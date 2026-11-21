// Views /login and /registro: one form for both. After logging in, the user goes back to
// the page that asked for it (?next=/mis-ayudas) or to the search page.
import { ApiError, errorMessage, login, register } from '../api.ts';
import { FormChecker } from '../forms.ts';
import { navigate, type ViewContext } from '../router.ts';
import { getSession, saveSession } from '../session.ts';

type Mode = 'login' | 'register';

export const PASSWORD_TOO_SHORT = 'La contraseña tiene que tener al menos 8 caracteres.';

const TEXT = {
  login: {
    title: 'Entrar',
    intro: 'Accede a tus ayudas guardadas y a tus alertas.',
    submit: 'Entrar',
    busy: 'Entrando…',
    switchText: '¿Todavía no tienes cuenta?',
    switchLink: 'Crea una gratis',
    switchPath: '/registro',
  },
  register: {
    title: 'Crear cuenta',
    intro: 'Guarda convocatorias, sigue sus plazos y recibe avisos de las nuevas.',
    submit: 'Crear cuenta',
    busy: 'Creando la cuenta…',
    switchText: '¿Ya tienes cuenta?',
    switchLink: 'Entra',
    switchPath: '/login',
  },
};

// Only paths of this app: "?next=https://other.site" must not take the user away.
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

// A labelled input with its hint and its error message (shown by CSS when invalid).
function field(id: string, label: string, attributes: string, hint = ''): string {
  return `<div class="field">
    <label class="field-label" for="${id}">${label}</label>
    <input class="input" id="${id}" name="${id}" ${attributes}
      ${hint ? `aria-describedby="${id}-hint"` : ''} />
    ${hint ? `<p class="field-hint" id="${id}-hint">${hint}</p>` : ''}
    <p class="field-error" id="${id}-error"><span class="visually-hidden">Error: </span><span class="field-error-text"></span></p>
  </div>`;
}

const ASIDE = `
  <aside class="auth-aside" aria-label="Qué puedes hacer en GrantLens">
    <h2>Las ayudas públicas, explicadas claro</h2>
    <ul class="check-list" role="list">
      <li>Busca con tus palabras entre las convocatorias de toda España.</li>
      <li>Guarda las que te interesan y sigue sus plazos.</li>
      <li>Recibe avisos cuando salgan convocatorias nuevas para ti.</li>
    </ul>
  </aside>`;

export function loginView(mode: Mode) {
  return (root: HTMLElement, { query }: ViewContext): void => {
    const text = TEXT[mode];
    const next = safeNext(query.get('next'));
    const keepNext = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
    if (getSession()) {
      navigate(next, { replace: true }); // already logged in
      return;
    }

    root.innerHTML = `
      <div class="auth-layout">
        <section class="auth-main">
          <h1>${text.title}</h1>
          <p class="auth-intro">${text.intro}</p>
          <form class="form" novalidate>
            ${mode === 'register' ? field('name', 'Nombre', 'autocomplete="name" required maxlength="100"') : ''}
            ${field('email', 'Email', 'type="email" autocomplete="username" required maxlength="254" spellcheck="false"')}
            ${
              mode === 'register'
                ? field('password', 'Contraseña', 'type="password" autocomplete="new-password" required minlength="8" maxlength="72"', 'Entre 8 y 72 caracteres.')
                : field('password', 'Contraseña', 'type="password" autocomplete="current-password" required maxlength="72"')
            }
            <div class="alert alert--error" role="alert" hidden></div>
            <button type="submit" class="button button--block">${text.submit}</button>
          </form>
          <p class="auth-switch">${text.switchText} <a href="${text.switchPath}${keepNext}">${text.switchLink}</a></p>
        </section>
        ${ASIDE}
      </div>`;

    const form = root.querySelector('form')!;
    const alertBox = root.querySelector<HTMLElement>('.alert')!;
    const button = root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const input = (id: string) => root.querySelector<HTMLInputElement>(`#${id}`)!;

    const checker = new FormChecker();
    if (mode === 'register') checker.add(input('name'), { required: 'Escribe tu nombre.' });
    checker.add(input('email'), {
      required: 'Escribe tu email.',
      email: 'Escribe un email válido, como nombre@ejemplo.com.',
    });
    checker.add(input('password'), {
      required: 'Escribe tu contraseña.',
      ...(mode === 'register' ? { minLength: [8, PASSWORD_TOO_SHORT] as [number, string] } : {}),
    });

    const setBusy = (busy: boolean) => {
      button.disabled = busy;
      if (busy) button.setAttribute('aria-busy', 'true'); // shows the spinner
      else button.removeAttribute('aria-busy');
      button.textContent = busy ? text.busy : text.submit;
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      alertBox.hidden = true;
      if (!checker.check()) return;

      const data = new FormData(form);
      const email = String(data.get('email')).trim();
      const password = String(data.get('password'));

      setBusy(true);
      try {
        const session =
          mode === 'register'
            ? await register(email, password, String(data.get('name')).trim())
            : await login(email, password);
        saveSession(session);
        navigate(next, { replace: true });
      } catch (err) {
        alertBox.textContent = errorMessage(err);
        alertBox.hidden = false;
        if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') input('password').select();
        if (err instanceof ApiError && err.code === 'EMAIL_TAKEN') input('email').focus();
        setBusy(false);
      }
    });
  };
}
