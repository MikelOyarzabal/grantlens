import { describe, expect, it } from 'vitest';
import { emptyState, errorState, formatDate, grantCard, loadingState, statusChip } from '../src/ui.ts';

describe('ui components', () => {
  it('names every status in words, not only with a color', () => {
    expect(statusChip('open')).toBe('<span class="chip chip--open">Abierta</span>');
    expect(statusChip('closed')).toContain('Cerrada');
    expect(statusChip('unknown')).toContain('Plazo sin fecha');
    expect(statusChip('cancelled')).toContain('Anulada');
  });

  it('formats API dates in Spanish without moving the day', () => {
    expect(formatDate('2026-12-01')).toBe('1 dic 2026');
    expect(formatDate(null)).toBe('Sin fecha');
  });

  it('escapes the API text in a grant card', () => {
    const html = grantCard({
      bdns_code: '1',
      title: '<img src=x onerror=alert(1)>',
      issuing_body: null,
      region: null,
      deadline: null,
      status: 'open',
    });
    document.body.innerHTML = html;

    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('.grant-card-link')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(document.querySelector('.grant-card-link')!.getAttribute('href')).toBe('/grants/1');
    expect(document.querySelector('.grant-card-meta')!.textContent).toContain('No especificado');
    // The title comes before the status in the HTML (screen readers reach it first).
    const header = document.querySelector('.grant-card-header')!;
    expect(header.firstElementChild!.tagName).toBe('H3');
  });

  it('shows loading as a busy <progress> (not a live region), and announces errors at once', () => {
    document.body.innerHTML = loadingState('Buscando…', 3) + loadingState() + errorState({ title: 'Error' });

    const bars = document.querySelectorAll('progress');
    expect([...bars].map((p) => p.getAttribute('aria-label'))).toEqual(['Buscando…', 'Cargando…']);
    expect(bars[0].hasAttribute('value')).toBe(false); // indeterminate
    expect(document.querySelector('[role=status], [aria-live]')).toBeNull();
    expect(document.querySelectorAll('.skeleton')).toHaveLength(3);
    expect(document.querySelector('[role=alert] h2')!.textContent).toBe('Error');
  });

  it('builds an empty state with its actions', () => {
    document.body.innerHTML = emptyState({ title: 'Nada', text: 'Prueba otra cosa', actionsHtml: '<a href="/">Volver</a>' });
    expect(document.querySelector('.state-actions a')!.textContent).toBe('Volver');
  });
});
