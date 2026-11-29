// View /mi-perfil: the profile that chooses the grants of "Convocatorias para ti" (on the home
// page). Everything is optional. Nothing is saved until "Guardar perfil" (changing a box or a
// menu never saves on its own), and the result is announced in a role="status" next to it.
import { errorMessage, getMe, updateProfile, type Profile } from '../api.ts';
import { escapeHtml } from '../dom.ts';
import { AGE_RANGES, BENEFICIARIES, INTERESTS, REGIONS } from '../filters.ts';
import { errorState, loadingState } from '../ui.ts';
import { statusMessenger } from './detail.ts';

function option(value: string, label: string, selected: string | null): string {
  return `<option value="${escapeHtml(value)}"${value === (selected ?? '') ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

function formHtml(profile: Profile): string {
  const interests = new Set(profile.interests);
  return `
    <form class="profile-form stack" novalidate aria-labelledby="profile-title">
      <fieldset class="interest-group">
        <legend class="field-label">¿Qué te interesa?</legend>
        <p class="field-hint" id="interests-hint">Elige uno o varios. Las recomendaciones salen de estos temas.</p>
        <ul class="interest-list" role="list">
          ${Object.entries(INTERESTS)
            .map(
              ([id, label]) => `
            <li class="field--check">
              <input class="checkbox" type="checkbox" id="interest-${id}" name="interests" value="${id}"
                aria-describedby="interests-hint"${interests.has(id) ? ' checked' : ''} />
              <label for="interest-${id}">${escapeHtml(label)}</label>
            </li>`,
            )
            .join('')}
        </ul>
      </fieldset>

      <div class="profile-grid">
        <div class="field">
          <label class="field-label" for="profile-region">Comunidad autónoma</label>
          <select class="select" id="profile-region" name="region" aria-describedby="profile-region-hint">
            ${option('', 'Sin indicar', profile.region === 'España' ? null : profile.region)}
            ${REGIONS.map((r) => option(r, r, profile.region)).join('')}
          </select>
          <p class="field-hint" id="profile-region-hint">Sin comunidad, solo verás convocatorias estatales.</p>
        </div>
        <div class="field">
          <label class="field-label" for="profile-beneficiary">¿Quién solicitaría las ayudas?</label>
          <select class="select" id="profile-beneficiary" name="beneficiary_type">
            ${option('', 'Sin indicar', profile.beneficiary_type)}
            ${Object.entries(BENEFICIARIES).map(([v, label]) => option(v, label, profile.beneficiary_type)).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="profile-age">Edad</label>
          <select class="select" id="profile-age" name="age_range">
            ${option('', 'Sin indicar', profile.age_range)}
            ${Object.entries(AGE_RANGES).map(([v, label]) => option(v, label, profile.age_range)).join('')}
          </select>
        </div>
      </div>

      <p class="field-hint">Tu perfil solo se usa para elegir convocatorias: no se envía a ningún modelo de IA.</p>
      <div class="profile-actions">
        <button class="button" type="submit">Guardar perfil</button>
        <p class="save-status" role="status"></p>
      </div>
      <p><a href="/">Ver las convocatorias para ti en la portada</a></p>
    </form>`;
}

export function profileView(root: HTMLElement): Promise<void> {
  root.innerHTML = `
    <section class="page-header">
      <h1 id="profile-title">Mi perfil</h1>
      <p>Cuéntanos un poco sobre ti y en la portada te recomendaremos convocatorias abiertas que encajan contigo. Todo es opcional.</p>
    </section>
    <div class="profile-body"></div>`;
  return loadProfile(root.querySelector<HTMLElement>('.profile-body')!);
}

async function loadProfile(container: HTMLElement): Promise<void> {
  container.innerHTML = loadingState('Cargando tu perfil…');
  let profile: Profile;
  try {
    profile = (await getMe()).profile;
  } catch (err) {
    container.innerHTML = errorState({
      title: 'No se ha podido cargar tu perfil',
      text: errorMessage(err),
      actionsHtml: '<button class="button" type="button" data-retry>Reintentar</button>',
    });
    container.querySelector('[data-retry]')!.addEventListener('click', () => void loadProfile(container));
    return;
  }
  container.innerHTML = formHtml(profile);
  wireForm(container.querySelector<HTMLFormElement>('.profile-form')!);
}

// The profile as the form has it now (empty menus clear the field).
export function profileFromForm(form: HTMLFormElement) {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? '') || null;
  return {
    region: value('region'),
    beneficiary_type: value('beneficiary_type'),
    age_range: value('age_range'),
    interests: data.getAll('interests').map(String),
  };
}

function wireForm(form: HTMLFormElement): void {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const say = statusMessenger(form.querySelector<HTMLElement>('.save-status')!);
  let saving = false;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return; // no double saves; aria-disabled (not disabled) keeps the focus on it
    saving = true;
    button.setAttribute('aria-disabled', 'true');
    button.textContent = 'Guardando…';
    try {
      const { profile } = await updateProfile(profileFromForm(form));
      say(
        profile.interests.length
          ? 'Perfil guardado. Tus convocatorias recomendadas están en la portada.'
          : 'Perfil guardado. Elige algún interés para ver convocatorias recomendadas.',
      );
    } catch (err) {
      say(`No se ha guardado: ${errorMessage(err)}`);
    } finally {
      saving = false;
      button.removeAttribute('aria-disabled');
      button.textContent = 'Guardar perfil';
    }
  });
}
