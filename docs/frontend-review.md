# Review of the client's visual base (Modern Web Guidance)

> Since 1 Dec 2026 all the code is under `src/`: file paths in this document are relative to `src/`, and the commands are run from `src/`.

Review made on 20 Nov 2026 with Google Chrome's Modern Web Guidance guides (guides of 12 Oct 2026), on the client's visual base (`client/src/styles/`, `client/index.html`, `client/src/ui.ts`, `client/src/forms.ts`, `client/src/views/login.ts`, `client/src/router.ts`). Guides consulted: accessibility, accessible-error-announcement, validate-input-after-interaction, required-field-feedback, autofill-sign-in-form, autofill-sign-up-form, respect-os-text-scale, css, css-layout, responsive-design, card, navbar, spinner, fluid-scaling, html, browser-ui-theming, motion, color, single-line-overflow, accessible-generated-content, same-document-transitions, faster-spa-view-transitions.

The line numbers of the findings are those of the code **before** the changes were applied. User-interface texts are quoted in Spanish, as the app shows them.

## Status

| Finding | Priority | Status |
| --- | --- | --- |
| A1 Focus ring with `outline` | High | Applied |
| A2 Error visible but not announced | High | Applied |
| A3 Initial `aria-invalid="false"` and announcement when leaving the field | Medium | Applied |
| A4 Heading order in login and sign-up | Medium | Applied |
| A5 Current menu page in forced colors | Medium | Applied |
| A6 "Cargando…" with `<progress>` | Medium | Applied |
| A7 Accessible "Error:" in the messages | Low | Applied |
| A8 `role="list"` on lists without bullets | Low | Applied (the rest of A8, not) |
| F1 `autocomplete="username"` | Medium | Applied |
| F2 "Mostrar contraseña" button | Low | Not applied (optional) |
| L1 Card actions and *hover* | Medium | Applied |
| L2 Card with `@container` | Low | When needed (2.5/2.7) |
| L3 `overflow: clip` | Low | Not applied (optional) |
| L4 Logical properties | Low | Not applied (optional) |
| L5 `<meta name="text-scale">` | Low | Not applied |
| C1 Reduced motion per component | Medium | Applied |
| C2 `:hover` without the disabled buttons | Medium | Applied |
| C3 Loose colors moved to tokens | Low | Applied |
| C4 `@layer utilities` | Low | Not applied (optional) |
| C5 Inline styles in `/componentes` | Low | Not applied (development page) |
| C6 Dark mode | Low | Not applied (optional) |
| H1 `<search>` | Low | Prepared (example in `/componentes`); used in 2.5 |
| H2 Title before the status in the card | Low | Applied |
| V1 Animations paused during the transition | Low | Accepted as is |

## Screenshots of the visual base: before and after

Screenshots of 20 Nov 2026, before the final search view (2.5): "before" is the provisional styling of 2.4 and "after" is the visual base (tokens, header, cards, forms with errors). The 1280 px ones were taken with headless Chrome; the 375 px ones with the browser panel, because headless Chrome does not go below about 500 px wide. The current interface is in the screenshots of [src/README.md](../src/README.md).

| Page | Before | After |
| --- | --- | --- |
| Search, 1280 px | ![Search before, 1280 px](screenshots/visual-base/before-1280-search.png) | ![Search after, 1280 px](screenshots/visual-base/after-1280-search.png) |
| Login, 1280 px | ![Login before, 1280 px](screenshots/visual-base/before-1280-login.png) | ![Login after, 1280 px](screenshots/visual-base/after-1280-login.png) |
| Search, 375 px | ![Search before, 375 px](screenshots/visual-base/before-375-search.jpg) | ![Search after, 375 px](screenshots/visual-base/after-375-search.jpg) |
| Login, 375 px | ![Login before, 375 px](screenshots/visual-base/before-375-login.jpg) | ![Login after, 375 px](screenshots/visual-base/after-375-login.jpg) |

Only after (there was no equivalent before):

- [Sign-up, 1280 px](screenshots/visual-base/after-1280-register.png)
- [Sign-up with field errors, 375 px](screenshots/visual-base/after-375-register-errors.jpg)
- [`/componentes` page with every component, 1280 px](screenshots/visual-base/after-1280-components.png)

## Accessibility

### A1 · HIGH · The focus of the cards cannot be seen in forced colors mode, and `:focus-visible` changes the radius of the elements
- `client/src/styles/base.css:100-104`, `client/src/styles/components.css:394-396`, `:427-429`, `:69-73`
- What happens: the focus ring is a `box-shadow`. In the card, the link removes its own ring (`box-shadow: none`) and the card draws it with another `box-shadow`; the `outline: 2px solid transparent` trick is only on the link, not on the card. In forced colors (Windows high contrast) the browser removes every `box-shadow`, so a card focused with the keyboard shows nothing. Also, the global rule sets `border-radius: var(--radius-sm)` on everything that receives focus: the menu's buttons and links (8 px radius) become 4 px when focused.
- Guide (accessibility): "Prefer `outline` over other properties for focus rings… provide an outline-based fallback… using the `forced-colors` media query" and "Pair custom focus outlines with `outline-offset`". Card: draw the focus on the card with `:has(a.card-link:focus-visible)`.
- Proposed change:
  ```css
  /* base.css */
  :focus-visible { outline: 2px solid var(--color-steel); outline-offset: 2px; }
  .site-header :focus-visible { outline-color: var(--color-text-on-dark); } /* 14.6:1 on navy */
  /* components.css */
  .grant-card-link:focus-visible { outline: none; }
  .grant-card:has(.grant-card-link:focus-visible) { outline: 2px solid var(--color-steel); outline-offset: 2px; }
  .input:focus-visible, .select:focus-visible { outline-offset: 0; }
  ```
  The `outline` follows the element's `border-radius` (it no longer needs changing), survives forced colors, and `--focus-ring` goes away. Fields with an error can keep their red `inset` plus the outline.
- Why: it is the base of the cards of 2.5 and 2.7; fixing it now avoids copying it into every view.

### A2 · HIGH · Error visible but not announced: required field emptied
- `client/src/forms.ts:43-59` (above all `:55-57`), together with `client/src/styles/components.css:326-329`
- What happens: if the user types in "Nombre", deletes it and leaves the field, `:user-invalid` applies (required and empty after interaction) and the CSS shows "Escribe tu nombre.", but the `blur` does nothing because `input.value === ''`. The field has no `aria-invalid` and the error is not in `aria-describedby`: the screen reader does not notice.
- Guide (accessible-error-announcement): set `aria-invalid` "at the exact same moment the visual state (`:user-invalid`) applies", checking `el.matches(':user-invalid')` on `blur`, `input` and `change`.
- Proposed change: on `blur`, decide with the visual state instead of the value:
  ```ts
  input.addEventListener('blur', () => {
    if (input.matches(':user-invalid') || input.value !== '') setFieldError(input, message());
  });
  ```
  (or directly `setFieldError(input, input.matches(':user-invalid') ? message() : null)` to let the browser decide).

### A3 · MEDIUM · `aria-invalid` with no initial value and no announcement when leaving the field
- `client/src/forms.ts:25-37`, `:43-59`
- What happens: the fields start without `aria-invalid`. The guide explains that Firefox and Safari expose an empty `required` field as invalid from page load, so "invalid" is heard before touching anything. Also, when an error appears on leaving a field, nobody announces it (the focus is already on the next field).
- Guide: "Set `aria-invalid="false"` until `:user-invalid` matches, rather than leaving the attribute unset" and "Announce an error that appears when the user leaves… through one polite live region for the page, a moment later" (about 500 ms). On submit, move the focus to the first wrong field (already done).
- Proposed change: in `FormChecker.add`, `input.setAttribute('aria-invalid', 'false')`; in `setFieldError(input, null)`, set `'false'` instead of removing it; and a single `<div aria-live="polite" class="visually-hidden">` for the page (for example in `index.html`) where `blur` writes "Label: message" with `setTimeout(…, 500)` only when the error appears. Do not make every `.field-error` a live region.

### A4 · MEDIUM · Heading order in login and sign-up (h2 before h1)
- `client/src/views/login.ts:49-57` and `:69-73`
- What happens: from 768 px the `<aside>` (with its `<h2>`) comes before the `<section>` with the `<h1>` in the DOM, so the heading outline starts with an h2.
- Guide (accessibility, html): "Use `<h1>`–`<h6>` elements sequentially"; "Use one `<h1>`… representing the main topic".
- Proposed change: put `${ASIDE}` after the `<section>` and place it on the left with `grid-template-areas` (the aside has nothing focusable, so it does not affect the tab order); or change its `<h2>` to a `<p class="auth-aside-title">`. Also remove `aria-labelledby` from the `<section class="auth-main">` (`:72`): it turns the section into a region, and the guide says "avoid labeling a `<section>`".

### A5 · MEDIUM · Current-page indicator of the menu in forced colors
- `client/src/styles/components.css:69-73`
- What happens: the current page is marked with a background and an underline made with an `inset` `box-shadow`; in forced colors both disappear and the two links look the same.
- Guide (navbar, color): "adapt custom borders and current-page indicators under `forced-colors: active`"; "Don't rely on… `box-shadow`… to convey… state".
- Proposed change: draw the mark with something that survives, for example `text-decoration: underline 2px; text-underline-offset: 0.35em` on `[aria-current='page']`, or a `border-block-end: 2px solid` (with `border-block-end: 2px solid transparent` on the others so nothing jumps).

### A6 · MEDIUM · "Cargando…" state as a live region instead of `<progress>`
- `client/src/ui.ts:37-44`, `client/src/styles/components.css:585-592`
- What happens: the spinner is a `div` with `role="status"` and text. The guide advises against live regions for interstitial states, and in forced colors the two border colors of the spinner become the same system color, so the ring no longer seems to spin.
- Guide (accessibility, spinner): "Don't use live regions for interstitial states like 'Loading…'… Use the HTML `<progress>` element"; the guide's spinner is `<progress aria-label="Loading" class="loading-spinner">` with `forced-color-adjust: none` and `CanvasText`/`Canvas` in `@media (forced-colors: active)`.
- Proposed change:
  ```ts
  return `<div class="state"><progress class="spinner" aria-label="${escapeHtml(message)}"></progress><p class="state-text">${escapeHtml(message)}</p></div>`;
  ```
  with `appearance: none` and the bar's pseudo-elements hidden in `.spinner` (it keeps its border and `rotate`), plus the `forced-colors` block. For the *skeleton* cards, the same `<progress>` in `.visually-hidden` instead of `role="status"`.

### A7 · LOW · The error message does not say "Error" accessibly
- `client/src/styles/components.css:293-301`, `client/src/views/login.ts:45`
- What happens: the icon is a `::before` with no text alternative, and the messages are worded as instructions ("Escribe tu email."), which are not recognized as an error without seeing the color.
- Guide (validate-input-after-interaction): "start each message with an error icon that has a text alternative such as 'Error' (the safest choice)".
- Proposed change: `<p class="field-error" id="…"><span class="visually-hidden">Error: </span><span></span></p>` (with `forms.ts` writing into the last `span`). Do not use `content: … / "Error"`: the generated-content guide advises against putting meaningful text in `content`.

### A8 · LOW · Several accessibility details
- `client/src/views/login.ts:44`: the hint "Entre 8 y 72 caracteres." is below the field; the guide asks to "place the hint above the input so autocomplete popovers don't cover it".
- `client/src/styles/components.css:692-697` (`.check-list`) and `:475-480` (`.card-list`, if it is a `<ul>` in 2.5): with `list-style: none` + `display: grid` Safari removes the list semantics; the guide: "In that case `role="list"` is required".
- `client/src/styles/base.css:126-133`: `.visually-hidden` without `margin: -1px; padding: 0; border: 0`; the guide proposes `.visually-hidden:where(:not(:focus-within, :active)) { … }` with everything `!important`.
- `client/src/ui.ts:56`, `:67`: `emptyState`/`errorState` always use `<h2>`; if a view puts them inside a section with an `<h2>`, the hierarchy breaks. Proposal: a `headingLevel = 2` parameter.

## Forms and autofill

### F1 · MEDIUM · `autocomplete` of the email
- `client/src/views/login.ts:77`
- What happens: `autocomplete="email"`.
- Guide (autofill-sign-in-form, autofill-sign-up-form): "For email inputs use `autocomplete="username"`, since `username` is recognized by password managers… even though you should use `type="email"`".
- Proposed change: `type="email" autocomplete="username"` in login and sign-up (the rest is already right: `current-password` / `new-password`, `required`, `spellcheck="false"`, pasting allowed).

### F2 · LOW · "Mostrar contraseña" button
- `client/src/views/login.ts:80-81`
- Guide: "You should add a Show password toggle". Proposal: `<button type="button" class="link-button" aria-pressed="false">Mostrar</button>` next to the field, switching `type` between `password` and `text`. (The "forgot password" link the guide also asks for does not apply: there is no password recovery in the plan.)

## Layout and responsive design

### L1 · MEDIUM · Card: actions layer and *hover* state
- `client/src/ui.ts:85-101`, `client/src/styles/components.css:389-392`, `:467-473`
- What happens: (a) `z-index: 1` is on the `.grant-card-actions` container, so the gap between the buttons covers the stretched link and a click there does nothing; (b) `.grant-card:hover` also applies when hovering "Guardar", as if it were going to navigate; (c) the actions are in a `div`.
- Guide (card): "Elevate interactive elements with `position: relative; z-index: 1`… Target types of elements (e.g. `a, button`)… Do NOT apply `z-index` to entire containers"; "Style the card itself on hover/focus" with `:has(a.card-link:hover)`; actions in a `<footer>`.
- Proposed change:
  ```css
  .grant-card :is(a:not(.grant-card-link), button, input, select) { position: relative; z-index: 1; }
  .grant-card:has(.grant-card-link:hover) { border-color: var(--color-steel); box-shadow: var(--shadow); }
  ```
  and `<footer class="grant-card-actions">` in `grantCard`.

### L2 · LOW · Card adapted to its container, not to the viewport
- `client/src/styles/components.css:375-481`
- Guide (card, css-layout): "Base the layout on the card's available space… make the card the size container (`container-type: inline-size`)". Today the card has no size rules; when 2.5/2.7 need them (for example actions on the right when wide), use `@container`, not `@media`. The `@media` rules of the header (`:91`) and of the login (`:666`) are page-level and fine.

### L3 · LOW · `overflow: hidden` where only clipping is wanted
- `client/src/styles/components.css:443` (`.grant-card-snippet`) and `:634` (`.auth-layout`)
- Guide (css-layout): "Don't reach for `overflow: hidden` when you only want to clip"; its `line-clamp` example uses `overflow: clip`. Proposal: `overflow: clip` in both.

### L4 · LOW · Physical properties
- `width`/`max-width`/`height` in `base.css:114-115`, `components.css:16`, `:573`, `:632`, etc.
- Guide (css): "Prefer logical properties" (`inline-size`, `max-inline-size`, `block-size`). A mechanical change, with no visual effect in Spanish.

### L5 · LOW · Text scale of the operating system
- `client/index.html:5`
- Guide (respect-os-text-scale): `<meta name="text-scale" content="scale">`. Only Chrome/Edge 146+; ignored elsewhere. The base is already prepared: everything in `rem`, `clamp()` with minimum and maximum in `rem` (max/min ≤ 2.5), `@media` in `rem` and no `font-size` on `html`.

## Modern CSS and maintenance

### C1 · MEDIUM · Global reduced motion with `0.01ms !important`
- `client/src/styles/base.css:194-202`
- What happens: it cancels every animation and transition with `*`. This also stops the spinners (the user no longer sees that something is happening) and the color transitions of buttons and fields, which are not motion.
- Guide (motion): "DO NOT globally apply `animation-duration: 0.01ms;`… handle reduced motion on a case-by-case basis… Keep non-motion transitions (such as `color` or `background-color`)"; spinner: "Slow down the animation significantly rather than stopping it entirely".
- Proposed change: delete the `*` block and put the rule in each component:
  ```css
  .spinner, .button[aria-busy='true']::before {
    animation: spin 0.8s linear infinite;
    @media (prefers-reduced-motion: reduce) { animation-duration: 3s; }
  }
  .skeleton-line { @media (prefers-reduced-motion: no-preference) { animation: shimmer 1.4s ease-in-out infinite; } }
  ```
  Keep the `::view-transition-*` block (`:204-208`), which is what the guide recommends.

### C2 · MEDIUM · `:hover` of the buttons also on disabled ones
- `client/src/styles/components.css:152-156` and `:189-193`
- What happens: a disabled button (or "Entrando…") changes its background on mouse hover.
- Guide (css, "Avoid overmatching"): `button:hover:not(:disabled)`.
- Proposed change: `.button:hover:not(:disabled, [aria-disabled='true']) { … }`.

### C3 · LOW · Loose colors outside the tokens
- `client/src/styles/components.css:607` (`#e7ebf0`), `:66`, `:71`, `:168`, `:170`, `:711` (`rgb(255 255 255 / …)`), `client/index.html:17` (`#2c5c8f` in the SVG)
- Guide (css): "DO NOT specify nontrivial styling values inline" / use tokens. Proposal: `--color-skeleton-shine`, `--color-on-dark-hover`, `--color-on-dark-active`, `--color-on-dark-border` in `tokens.css`; in the logo, `fill="currentColor"` with `color: var(--color-steel)` on `.brand-mark`.

### C4 · LOW · Global reset with `*` and an empty `utilities` layer
- `client/src/styles/base.css:3-7`; `client/src/style.css:3`
- Guide (css): "DO NOT use global resets (styles on `*`)… apply reset styles to specific element types". The `box-sizing` on `*` is harmless here (there are no web components); it can stay, or be limited to `:where(*, *::before, *::after)`, which does not change the behavior. Separately: `.visually-hidden` and `.stack` are utilities and could go to `@layer utilities`, which is declared but empty.

### C5 · LOW · Inline styles in `/componentes`
- `client/src/views/components.ts:32-35`, `:46`, `:53`
- Guide (html): "DON'T use inline styles for static design". It is a development page, but views 2.5–2.7 will copy from it: better a `.cluster { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }` utility in `@layer utilities`. The `style="--stack-space: …"` does follow the guide (passing values through custom properties).

### C6 · LOW (optional) · Dark mode
- `client/src/styles/tokens.css:5` (`color-scheme: light`)
- Guide (color): "Support light and dark color schemes". Optional for a prototype; the layered tokens would put it in one `@media (prefers-color-scheme: dark)` block. Not recommended before the hand-in.

## HTML semantics

### H1 · LOW (for 2.5) · `<search>` element
- Guide (html): "use `<search>` to enclose search and filtering mechanisms". The search form and the filters of 2.5 should go inside `<search>`.

### H2 · LOW · Order of the content in the card
- `client/src/ui.ts:87-92`
- The status chip and the BDNS code come before the title. When jumping by headings, the screen reader lands on the title and does not hear the status. Guide (card): the heading holds the link and, if there is a badge, the region is a `<header>`. Proposal: a `<header>` with the `<h3>` first and the chip after it (it can still be shown on top with `grid-template-areas`, because the chip is not focusable).

## Performance

Nothing to change: there are no LCP images, web fonts or third-party scripts; `index.html` loads a single module. Caching views with `content-visibility: hidden` (faster-spa-view-transitions) does not fit: the routes are dynamic (`/grants/:code`) and the guide advises against it without an eviction strategy. `content-visibility: auto` on lists is not needed either, with 50 results at most.

## View Transitions

### V1 · LOW · Animations paused inside the transition
- `client/src/router.ts:84-90`
- Guide (same-document-transitions): "DO NOT transition elements with active animations… any animations will appear to be paused". If the new view starts with the spinner or the *skeleton*, they will look frozen for about 200 ms. Acceptable; if it bothers, draw "Cargando…" without animation during the transition, or start the animation with a small `animation-delay`.

(The rest of the View Transitions already complies, see below.)

## Already follows current practice
- Cascade layers declared in order at the start (`style.css:3`) and tokens on `:root`; no BEM to fight specificity.
- `:user-invalid` / `:user-valid` (not `:invalid`), `:has()` to show the error and hide the hint, and the error linked in `aria-describedby` only while there is an error (not from the HTML). On submit with errors, the focus goes to the first wrong field; the submit button is not disabled until it is submitted.
- Forms: `<form>`, `<label for>`, `type="email"`, `required`, correct password `autocomplete`, the name in a single field, pasting passwords allowed, clear button texts ("Entrar", "Crear cuenta").
- `lang="es"`, `viewport` without blocking zoom, a `<title>` per page with the site name at the end, one `<main>`, `<nav aria-label>`, skip link with a `tabindex="-1"` target, `aria-current="page"`, decorative SVGs with `aria-hidden`, a logo whose name includes the visible text.
- Card with a stretched link on the title (`::after`, a single tab stop) and the focus drawn on the card with `:has()`; `<article>` as root; the snippet clamped with the `-webkit-line-clamp` + `line-clamp` trio.
- Fluid type with `clamp(rem + vw)` and maximum ≤ 2.5 × minimum; `text-wrap: balance`/`pretty`; `100dvh`; `@media` with range syntax in `rem`; `gap` in flex/grid; individual `rotate`/`translate` in animations; `color-mix()` in `srgb` (not in `oklch`).
- Touch targets of 44 px (36 px the small one, above 24 px); AA contrast documented; field border at 3.6:1 (WCAG 1.4.11).
- View Transitions: detection of `startViewTransition`, no animation on first load or with `prefers-reduced-motion`, `::view-transition-*` with `animation: none` under `reduce`, a single `view-transition-name` (`page`) only on `<main>`, an `opacity` + `translate` animation, and the focus moves to the new page's container (`tabindex="-1"`) when the DOM update ends, as the guide asks.

## axe-core audit (task 4.1, 24 Nov)

`axe-core` 4.14.1 installed with npm as a development dependency of the client (exact version), with the WCAG 2.0, 2.1 and 2.2 A/AA rules and axe's *best practices*.

### In the tests (Vitest + jsdom)

`client/tests/a11y.test.ts` opens every page of the real app (the header, menu and footer of `index.html`, and the routes of `main.ts`) with a fake API, and fails if axe finds any violation in the whole document:

| Page | States |
| --- | --- |
| Home and search | before searching; with 3 results (open, no date, closed) and the filters open; no results; service down; no clear results and its approximate results; results with "y 2 más" |
| Home, logged in (added 29 Nov) | "Convocatorias para ti" with the State-only note; empty profile; nothing clear for the profile |
| Detail | with the AI summary, logged out; logged in, with an assistant answer and its fragments open; on a server without an LLM (`LLM_PROVIDER=none`, added 1 Dec); with the other grants of the same call; cancelled; "Convocatoria no encontrada" |
| Mis ayudas | with saved grants, upcoming deadlines, alerts and new matches; with nothing saved |
| Mi perfil (added 29 Nov) | before and after saving |
| Login and sign-up | empty, and after submitting them empty (with each field's errors) |
| 404 | "Página no encontrada" |

A control test adds a field without a label and an image without `alt` and checks that axe finds them, so the audit cannot pass vacuously because of a mounting failure. **Result: 0 violations**; the client did not need any change on 24 Nov, and the pages added later pass too.

jsdom does not lay out or paint the page, so contrast (`color-contrast`) is turned off in these tests and checked in a real browser.

### In Chrome, with real data

With `npm run dev` (Vite forwards `/api` to the Docker gateway), axe-core is loaded into the page from `/node_modules/axe-core/axe.min.js`, served by Vite (no CDN), and run with every rule, contrast included, on: search (before searching, with results and with the filters open), the detail of 936969 (with its summary and a real answer of the assistant from qwen3:8b), 940328 (cancelled), `/grants/1`, Mis ayudas (one saved grant, one alert and 20 new matches), login and sign-up (empty and with errors) and the 404. **0 violations; 0 texts with contrast "to review"**; between 11 and 119 texts with their contrast checked on each page. The test user was deleted afterwards.

The pages added on 29 Nov (Mi perfil and the recommendations) were checked in Chrome on 10 Dec with the axe DevTools extension (axe-core 4.13.0, WCAG 2.1 AA rules), on the Docker stack and logged in: the home page with "Convocatorias para ti", the results of "ayudas al emprendimiento juvenil en Andalucía", the detail of 937990, Mi perfil and Mis ayudas. **0 issues on all 5 pages** (0 automatic, 0 from the guided tests, 0 manual).

To repeat it: open `http://localhost:5173`, and in the DevTools console:

```js
await import('/node_modules/axe-core/axe.min.js'); // defines window.axe
(await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations
```

axe finds automatically a part of the problems (around a third of the WCAG criteria). The rest (focus order, screen reader announcements, 200 % zoom, 320 px) was reviewed by hand in tasks 2.8, 3.3 and 3.5.
