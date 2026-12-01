// Assistant "¿Cumplo los requisitos?" in the detail view (task 3.5). The question goes to
// POST /api/assistant/chat (logged-in users), which answers from the fragments of this grant's
// official text that are most relevant to it. The answer appears as it is written (streaming).
//
// Screen readers: the answer is in a polite live region with aria-busy="true" while it is being
// written, so it is not read piece by piece; when it ends aria-busy goes back to "false" and
// the whole answer is read once. The fragments used are under the answer, folded (<details>).
import { ApiError, askAssistant, errorMessage, type AssistantFragment, type GrantDetail } from '../api.ts';
import { escapeHtml } from '../dom.ts';
import { FormChecker } from '../forms.ts';
import { getSession } from '../session.ts';

export const DISCLAIMER = 'Orientación, no asesoramiento legal.';

// The server has no LLM (LLM_PROVIDER=none, e.g. a computer without a GPU): said before anyone
// types a question, and also if the server is reconfigured while the page is open.
export const DISABLED_MESSAGE =
  'El asistente no está activado en esta instalación de GrantLens, porque no tiene un modelo de lenguaje configurado. ' +
  'El resto de la convocatoria, incluido el resumen si lo tiene, se ve igual.';
// The server has an LLM, but it does not answer now (e.g. Ollama stopped or still loading).
export const UNAVAILABLE_MESSAGE =
  'El asistente no está disponible ahora mismo: el modelo de lenguaje no responde. Inténtalo de nuevo en unos minutos.';

export function assistantAvailable(grant: GrantDetail): boolean {
  return grant.text_source === 'extract' || grant.text_source === 'pdf';
}

export function assistantHtml(grant: GrantDetail): string {
  const intro =
    '<p class="section-intro">Pregunta sobre esta convocatoria. La respuesta sale solo de su texto oficial y es orientativa: no decide si cumples los requisitos.</p>';
  if (grant.assistant_enabled === false) {
    return `<section class="assistant" aria-labelledby="assistant-title">
        <h2 id="assistant-title">¿Cumplo los requisitos?</h2>
        <p class="alert alert--info assistant-disabled">${DISABLED_MESSAGE}</p>
      </section>`;
  }
  if (!getSession()) {
    const next = encodeURIComponent(`/grants/${grant.bdns_code}`);
    return `<section class="assistant" aria-labelledby="assistant-title">
        <h2 id="assistant-title">¿Cumplo los requisitos?</h2>
        ${intro}
        <p><a class="button button--secondary" href="/login?next=${next}">Entra para preguntar<span class="visually-hidden"> sobre esta convocatoria</span></a></p>
      </section>`;
  }
  return `<section class="assistant" aria-labelledby="assistant-title">
      <h2 id="assistant-title">¿Cumplo los requisitos?</h2>
      ${intro}
      <form class="assistant-form" novalidate>
        <div class="field">
          <label class="field-label" for="assistant-q">Tu pregunta</label>
          <p class="field-hint" id="assistant-q-hint">Por ejemplo: ¿pueden pedirla estudiantes de máster? No escribas datos personales como tu nombre o tu DNI.</p>
          <div class="search-row">
            <input class="input" id="assistant-q" name="question" type="text" required minlength="5" maxlength="500"
              autocomplete="off" enterkeyhint="send" aria-describedby="assistant-q-hint assistant-q-error" />
            <button class="button" type="submit">Preguntar</button>
          </div>
          <p class="field-error" id="assistant-q-error"><span class="visually-hidden">Error: </span><span class="field-error-text"></span></p>
        </div>
      </form>
      <div class="assistant-result" hidden>
        <p class="assistant-question"></p>
        <div class="assistant-answer" aria-live="polite" aria-busy="false"></div>
        <progress class="visually-hidden" aria-label="Escribiendo la respuesta" hidden></progress>
        <p class="assistant-disclaimer">${DISCLAIMER} <a href="${escapeHtml(grant.source_url)}" rel="noopener noreferrer">Comprueba los requisitos en la convocatoria oficial<span class="visually-hidden"> (sitio externo)</span></a>.</p>
        <details class="assistant-sources">
          <summary></summary>
          <ol class="assistant-fragments"></ol>
        </details>
      </div>
    </section>`;
}

function fragmentsHtml(fragments: AssistantFragment[]): string {
  return fragments
    .map((f) => `<li value="${f.number}"><p class="fragment-text">${escapeHtml(f.text.trim())}</p></li>`)
    .join('');
}

export function wireAssistant(section: HTMLElement, grant: GrantDetail): void {
  const form = section.querySelector<HTMLFormElement>('.assistant-form');
  if (!form) return; // no session: only the login link
  const input = form.querySelector<HTMLInputElement>('#assistant-q')!;
  const button = form.querySelector<HTMLButtonElement>('button')!;
  const result = section.querySelector<HTMLElement>('.assistant-result')!;
  const question = result.querySelector<HTMLElement>('.assistant-question')!;
  const answer = result.querySelector<HTMLElement>('.assistant-answer')!;
  const progress = result.querySelector<HTMLProgressElement>('progress')!;
  const sources = result.querySelector<HTMLDetailsElement>('.assistant-sources')!;
  const checker = new FormChecker().add(input, {
    required: 'Escribe tu pregunta.',
    minLength: [5, 'Escribe una pregunta de al menos 5 caracteres.'],
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.getAttribute('aria-disabled') === 'true') return; // one question at a time
    if (!checker.check()) return;
    const text = input.value.trim();

    result.hidden = false;
    question.textContent = `Tu pregunta: «${text}»`;
    answer.textContent = '';
    answer.classList.remove('assistant-answer--error');
    answer.setAttribute('aria-busy', 'true');
    progress.hidden = false;
    sources.hidden = true;
    sources.open = false;
    button.setAttribute('aria-disabled', 'true');
    button.setAttribute('aria-busy', 'true');

    const finish = (error?: string) => {
      if (error) {
        answer.textContent = error;
        answer.classList.add('assistant-answer--error');
      }
      progress.hidden = true;
      answer.setAttribute('aria-busy', 'false'); // now the whole answer is read
      button.removeAttribute('aria-disabled');
      button.removeAttribute('aria-busy');
    };

    try {
      await askAssistant(grant.bdns_code, text, {
        onStart: (fragments) => {
          sources.querySelector('summary')!.textContent = `Fragmentos de la convocatoria usados (${fragments.length})`;
          sources.querySelector('ol')!.innerHTML = fragmentsHtml(fragments);
          sources.hidden = fragments.length === 0;
        },
        onText: (piece) => answer.append(piece),
      });
      finish();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      const message =
        code === 'NO_TEXT'
          ? 'Esta convocatoria no tiene texto oficial con el que responder.'
          : code === 'RATE_LIMITED'
            ? 'Has hecho muchas preguntas seguidas. Espera un minuto y vuelve a probar.'
            : code === 'ASSISTANT_DISABLED'
              ? DISABLED_MESSAGE
              : code === 'ASSISTANT_UNAVAILABLE'
                ? UNAVAILABLE_MESSAGE
                : `No se ha podido responder. ${errorMessage(err)}`;
      finish(message);
    }
  });
}
