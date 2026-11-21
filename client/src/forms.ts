// Field checks for the forms, with the error shown under each field (styles: .field-error).
// The browser's :user-invalid colours a field the user got wrong; this file keeps the ARIA
// state in step with it (aria-invalid at the same moment), writes the message in Spanish
// and announces it, so screen readers hear what sighted users see.

export interface FieldRules {
  required?: string; // message when empty
  email?: string; // message when it is not an email
  minLength?: [number, string]; // [length, message]: checked here because browsers only
  // apply minlength to typed text, not to pasted or filled values
}

function problem(input: HTMLInputElement, rules: FieldRules): string | null {
  const value = input.value.trim();
  if (!value) return rules.required ?? null;
  if (rules.email && input.validity.typeMismatch) return rules.email;
  if (rules.minLength && input.value.length < rules.minLength[0]) return rules.minLength[1];
  return null;
}

// :user-invalid = the browser already shows this field as wrong (after the user changed
// it). Older engines (and jsdom in the tests) do not know the selector.
function userInvalid(input: HTMLInputElement): boolean {
  try {
    return input.matches(':user-invalid');
  } catch {
    return false;
  }
}

function errorText(input: HTMLInputElement): HTMLElement {
  return input.closest('.field')!.querySelector<HTMLElement>('.field-error-text')!;
}

// One polite live region for the whole page (in index.html), written a moment after the
// user leaves a field, when the focus has already moved on.
const ANNOUNCE_DELAY_MS = 500;

export function announce(message: string): void {
  let region = document.getElementById('announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'announcer';
    region.className = 'visually-hidden';
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  const target = region;
  target.textContent = '';
  setTimeout(() => {
    target.textContent = message;
  }, ANNOUNCE_DELAY_MS);
}

// Shows (message) or clears (null) the error of a field. aria-invalid is always "true" or
// "false", never missing: Firefox and Safari report an empty required field as invalid
// from the start if the attribute is not there.
export function setFieldError(input: HTMLInputElement, message: string | null): void {
  const field = input.closest('.field')!;
  const error = field.querySelector<HTMLElement>('.field-error')!;
  const hint = field.querySelector<HTMLElement>('.field-hint');
  errorText(input).textContent = message ?? '';
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  if (message) input.setAttribute('aria-describedby', error.id);
  else if (hint) input.setAttribute('aria-describedby', hint.id);
  else input.removeAttribute('aria-describedby');
}

export class FormChecker {
  private readonly fields: [HTMLInputElement, FieldRules][] = [];

  // Checks a field when the user leaves it, and clears its error as soon as it is fixed.
  add(input: HTMLInputElement, rules: FieldRules): this {
    this.fields.push([input, rules]);
    input.setAttribute('aria-invalid', 'false');
    const message = () => problem(input, rules);
    // Keep the text ready, for when :user-invalid shows the error box by itself.
    const keepText = () => {
      errorText(input).textContent = message() ?? '';
    };
    keepText();

    input.addEventListener('input', () => {
      keepText();
      if (input.getAttribute('aria-invalid') === 'true' && !message()) setFieldError(input, null);
    });

    input.addEventListener('blur', () => {
      const msg = message();
      // Wrong and either written in, or already shown as wrong by the browser (e.g. a
      // required field the user typed in and then emptied).
      const show = msg !== null && (input.value !== '' || userInvalid(input));
      const wasShown = input.getAttribute('aria-invalid') === 'true';
      setFieldError(input, show ? msg : null);
      if (show && !wasShown) {
        const label = input.labels?.[0]?.textContent?.trim() ?? '';
        announce(`${label}: ${msg}`);
      }
    });
    return this;
  }

  // On submit: marks every wrong field and focuses the first one (its error is read with
  // it, through aria-describedby). True if all are right.
  check(): boolean {
    let first: HTMLInputElement | null = null;
    for (const [input, rules] of this.fields) {
      const message = problem(input, rules);
      setFieldError(input, message);
      if (message && !first) first = input;
    }
    first?.focus();
    return first === null;
  }
}
