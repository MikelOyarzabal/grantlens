// Views /login and /registro: one form for both. After logging in, the user goes back to
// the page that asked for it (?next=/mis-ayudas) or to the search page.
import { ApiError, errorMessage, login, register } from '../api.ts';
import { navigate, type ViewContext } from '../router.ts';
import { getSession, saveSession } from '../session.ts';

type Mode = 'login' | 'register';

const PASSWORD_TOO_SHORT = 'La contraseña tiene que tener al menos 8 caracteres.';

const TEXT = {
  login: {
    title: 'Entrar',
    submit: 'Entrar',
    busy: 'Entrando…',
    switchText: '¿No tienes cuenta?',
    switchLink: 'Crea una',
    switchPath: '/registro',
  },
  register: {
    title: 'Crear cuenta',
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
      <section class="auth-card" aria-labelledby="auth-title">
        <h1 id="auth-title">${text.title}</h1>
        <form novalidate>
          ${
            mode === 'register'
              ? `<label for="name">Nombre</label>
                 <input id="name" name="name" autocomplete="name" required maxlength="100" />`
              : ''
          }
          <label for="email">Email</label>
          <input id="email" name="email" type="email" autocomplete="email" required maxlength="254" />
          <label for="password">Contraseña</label>
          <input id="password" name="password" type="password" required minlength="8" maxlength="72"
            autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}"
            ${mode === 'register' ? 'aria-describedby="password-hint"' : ''} />
          ${mode === 'register' ? '<p id="password-hint" class="hint">Entre 8 y 72 caracteres.</p>' : ''}
          <p class="form-error" role="alert" hidden></p>
          <button type="submit" class="button">${text.submit}</button>
        </form>
        <p class="auth-switch">${text.switchText} <a href="${text.switchPath}${keepNext}">${text.switchLink}</a></p>
      </section>`;

    const form = root.querySelector('form')!;
    const errorBox = root.querySelector<HTMLParagraphElement>('.form-error')!;
    const button = root.querySelector<HTMLButtonElement>('button[type=submit]')!;

    const showError = (message: string) => {
      errorBox.textContent = message;
      errorBox.hidden = false;
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorBox.hidden = true;

      // The browser's own checks (required, type=email, minlength...), shown in Spanish.
      const invalid = form.querySelector<HTMLInputElement>('input:invalid');
      if (invalid) {
        showError(fieldProblem(invalid));
        invalid.focus();
        return;
      }

      const data = new FormData(form);
      const email = String(data.get('email')).trim();
      const password = String(data.get('password'));
      // Browsers only apply minlength to what the user types, not to pasted or filled values.
      if (mode === 'register' && password.length < 8) {
        showError(PASSWORD_TOO_SHORT);
        form.querySelector<HTMLInputElement>('#password')!.focus();
        return;
      }

      button.disabled = true;
      button.textContent = text.busy;
      try {
        const session =
          mode === 'register'
            ? await register(email, password, String(data.get('name')).trim())
            : await login(email, password);
        saveSession(session);
        navigate(next, { replace: true });
      } catch (err) {
        showError(errorMessage(err));
        if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') {
          form.querySelector<HTMLInputElement>('#password')!.select();
        }
        button.disabled = false;
        button.textContent = text.submit;
      }
    });
  };
}

function fieldProblem(input: HTMLInputElement): string {
  const label = input.labels?.[0]?.textContent ?? 'Este campo';
  if (input.validity.valueMissing) return `Falta: ${label.toLowerCase()}.`;
  if (input.validity.typeMismatch) return 'El email no parece válido.';
  if (input.validity.tooShort) return PASSWORD_TOO_SHORT;
  return `Revisa el campo ${label.toLowerCase()}.`;
}
