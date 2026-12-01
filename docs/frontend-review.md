# Revisión de la base visual del cliente (Modern Web Guidance)

> Desde el 1 dic 2026 todo el código está en `src/`: las rutas de este documento son relativas a `src/`, y los comandos se ejecutan desde `src/`.

Revisión hecha el 20 nov 2026 con la skill `modern-web-guidance` (plugin de Google Chrome; guías del 12 oct 2026), sobre la base visual del cliente (`client/src/styles/`, `client/index.html`, `client/src/ui.ts`, `client/src/forms.ts`, `client/src/views/login.ts`, `client/src/router.ts`). Guías consultadas: accessibility, accessible-error-announcement, validate-input-after-interaction, required-field-feedback, autofill-sign-in-form, autofill-sign-up-form, respect-os-text-scale, css, css-layout, responsive-design, card, navbar, spinner, fluid-scaling, html, browser-ui-theming, motion, color, single-line-overflow, accessible-generated-content, same-document-transitions, faster-spa-view-transitions.

Los números de línea de los hallazgos son los del código **antes** de aplicar los cambios.

## Estado

| Hallazgo | Prioridad | Estado |
| --- | --- | --- |
| A1 Anillo de foco con `outline` | Alta | Aplicado |
| A2 Error visible pero no anunciado | Alta | Aplicado |
| A3 `aria-invalid="false"` inicial y anuncio al salir del campo | Media | Aplicado |
| A4 Orden de encabezados en login y registro | Media | Aplicado |
| A5 Página actual del menú en colores forzados | Media | Aplicado |
| A6 "Cargando…" con `<progress>` | Media | Aplicado |
| A7 "Error:" accesible en los mensajes | Baja | Aplicado |
| A8 `role="list"` en listas sin viñetas | Baja | Aplicado (el resto de A8, no) |
| F1 `autocomplete="username"` | Media | Aplicado |
| F2 Botón "Mostrar contraseña" | Baja | Pendiente, opcional en la 2.8 |
| L1 Acciones de la tarjeta y *hover* | Media | Aplicado |
| L2 Tarjeta con `@container` | Baja | Cuando haga falta (2.5/2.7) |
| L3 `overflow: clip` | Baja | Pendiente, opcional en la 2.8 |
| L4 Propiedades lógicas | Baja | Pendiente, opcional en la 2.8 |
| L5 `<meta name="text-scale">` | Baja | No aplicado |
| C1 Reducción de movimiento por componente | Media | Aplicado |
| C2 `:hover` sin los botones desactivados | Media | Aplicado |
| C3 Colores sueltos a tokens | Baja | Aplicado |
| C4 `@layer utilities` | Baja | Pendiente, opcional en la 2.8 |
| C5 Estilos en línea en `/componentes` | Baja | No aplicado (página de desarrollo) |
| C6 Modo oscuro | Baja | Pendiente, opcional en la 2.8 |
| H1 `<search>` | Baja | Preparado (ejemplo en `/componentes`); se usa en la 2.5 |
| H2 Título antes que el estado en la tarjeta | Baja | Aplicado |
| V1 Animaciones paradas durante la transición | Baja | Aceptado tal cual |

## Capturas de la base visual: antes y después

Capturas del 20 nov 2026, antes de la vista de búsqueda definitiva (2.5): «antes» son los estilos provisionales de la 2.4 y «después», la base visual (tokens, cabecera, tarjetas, formularios con errores). Las de 1280 px se hicieron con Chrome *headless*; las de 375 px, con el panel del navegador, porque Chrome *headless* no baja de unos 500 px de ancho. La interfaz actual se ve en las capturas de [src/README.md](../src/README.md).

| Página | Antes | Después |
| --- | --- | --- |
| Búsqueda, 1280 px | ![Búsqueda antes, 1280 px](screenshots/visual-base/before-1280-search.png) | ![Búsqueda después, 1280 px](screenshots/visual-base/after-1280-search.png) |
| Login, 1280 px | ![Login antes, 1280 px](screenshots/visual-base/before-1280-login.png) | ![Login después, 1280 px](screenshots/visual-base/after-1280-login.png) |
| Búsqueda, 375 px | ![Búsqueda antes, 375 px](screenshots/visual-base/before-375-search.jpg) | ![Búsqueda después, 375 px](screenshots/visual-base/after-375-search.jpg) |
| Login, 375 px | ![Login antes, 375 px](screenshots/visual-base/before-375-login.jpg) | ![Login después, 375 px](screenshots/visual-base/after-375-login.jpg) |

Solo después (no había equivalente antes):

- [Registro, 1280 px](screenshots/visual-base/after-1280-register.png)
- [Registro con errores en los campos, 375 px](screenshots/visual-base/after-375-register-errors.jpg)
- [Página `/componentes` con todos los componentes, 1280 px](screenshots/visual-base/after-1280-components.png)

## Accesibilidad

### A1 · ALTA · El foco de las tarjetas no se ve en modo de colores forzados, y `:focus-visible` cambia el radio de los elementos
- `client/src/styles/base.css:100-104`, `client/src/styles/components.css:394-396`, `:427-429`, `:69-73`
- Qué pasa: el anillo de foco es un `box-shadow`. En la tarjeta, el enlace quita su propio anillo (`box-shadow: none`) y lo dibuja la tarjeta con otro `box-shadow`; el truco del `outline: 2px solid transparent` solo está en el enlace, no en la tarjeta. En colores forzados (alto contraste de Windows) el navegador quita todos los `box-shadow`, así que una tarjeta enfocada con teclado no muestra nada. Además, la regla global pone `border-radius: var(--radius-sm)` a todo lo que recibe foco: los botones y enlaces del menú (radio 8 px) pasan a 4 px al enfocarlos.
- Guía (accessibility): "Prefer `outline` over other properties for focus rings… provide an outline-based fallback… using the `forced-colors` media query" y "Pair custom focus outlines with `outline-offset`". Card: dibujar el foco en la tarjeta con `:has(a.card-link:focus-visible)`.
- Cambio propuesto:
  ```css
  /* base.css */
  :focus-visible { outline: 2px solid var(--color-steel); outline-offset: 2px; }
  .site-header :focus-visible { outline-color: var(--color-text-on-dark); } /* 14,6:1 sobre navy */
  /* components.css */
  .grant-card-link:focus-visible { outline: none; }
  .grant-card:has(.grant-card-link:focus-visible) { outline: 2px solid var(--color-steel); outline-offset: 2px; }
  .input:focus-visible, .select:focus-visible { outline-offset: 0; }
  ```
  El `outline` sigue el `border-radius` del elemento (ya no hace falta cambiarlo), sobrevive a los colores forzados y desaparece `--focus-ring`. Los campos con error pueden quedarse con su `inset` rojo + el outline.
- Por qué: es la base de las tarjetas de la 2.5 y 2.7; arreglarlo ahora evita copiarlo en cada vista.

### A2 · ALTA · Error visible pero no anunciado: campo obligatorio vaciado
- `client/src/forms.ts:43-59` (sobre todo `:55-57`), junto con `client/src/styles/components.css:326-329`
- Qué pasa: si el usuario escribe en "Nombre", lo borra y sale del campo, `:user-invalid` se activa (obligatorio y vacío tras interactuar) y el CSS muestra "Escribe tu nombre.", pero el `blur` no hace nada porque `input.value === ''`. El campo queda sin `aria-invalid` y el error fuera de `aria-describedby`: el lector de pantalla no se entera.
- Guía (accessible-error-announcement): poner `aria-invalid` "at the exact same moment the visual state (`:user-invalid`) applies", comprobando `el.matches(':user-invalid')` en `blur`, `input` y `change`.
- Cambio propuesto: en el `blur`, decidir con el estado visual en vez de con el valor:
  ```ts
  input.addEventListener('blur', () => {
    if (input.matches(':user-invalid') || input.value !== '') setFieldError(input, message());
  });
  ```
  (o directamente `setFieldError(input, input.matches(':user-invalid') ? message() : null)` si se quiere que el navegador mande).

### A3 · MEDIA · `aria-invalid` sin valor inicial y sin anuncio al salir del campo
- `client/src/forms.ts:25-37`, `:43-59`
- Qué pasa: los campos empiezan sin `aria-invalid`. La guía explica que Firefox y Safari exponen un campo `required` vacío como inválido desde que se carga la página, así que se oye "inválido" antes de tocar nada. Además, cuando aparece un error al salir de un campo, nadie lo anuncia (el foco ya está en el siguiente campo).
- Guía: "Set `aria-invalid="false"` until `:user-invalid` matches, rather than leaving the attribute unset" y "Announce an error that appears when the user leaves… through one polite live region for the page, a moment later" (unos 500 ms). Al enviar, mover el foco al primer campo mal (ya se hace).
- Cambio propuesto: en `FormChecker.add`, `input.setAttribute('aria-invalid', 'false')`; en `setFieldError(input, null)`, poner `'false'` en vez de quitarlo; y un único `<div aria-live="polite" class="visually-hidden">` para la página (p. ej. en `index.html`) donde el `blur` escribe "Etiqueta: mensaje" con `setTimeout(…, 500)` solo cuando el error aparece. No hacer de cada `.field-error` una región viva.

### A4 · MEDIA · Orden de encabezados en login y registro (h2 antes que h1)
- `client/src/views/login.ts:49-57` y `:69-73`
- Qué pasa: desde 768 px el `<aside>` (con su `<h2>`) va antes que la `<section>` con el `<h1>` en el DOM, así que el esquema de encabezados empieza por h2.
- Guía (accessibility, html): "Use `<h1>`–`<h6>` elements sequentially"; "Use one `<h1>`… representing the main topic".
- Cambio propuesto: poner `${ASIDE}` después de la `<section>` y colocarlo a la izquierda con `grid-template-areas` (el aside no tiene nada enfocable, así que no afecta al orden de tabulación); o cambiar su `<h2>` por un `<p class="auth-aside-title">`. Además, quitar `aria-labelledby` de la `<section class="auth-main">` (`:72`): convierte la sección en una región, y la guía dice "avoid labeling a `<section>`".

### A5 · MEDIA · Indicador de página actual del menú en colores forzados
- `client/src/styles/components.css:69-73`
- Qué pasa: la página actual se marca con fondo + subrayado con `box-shadow inset`; en colores forzados desaparecen los dos y los dos enlaces se ven iguales.
- Guía (navbar, color): "adapt custom borders and current-page indicators under `forced-colors: active`"; "Don't rely on… `box-shadow`… to convey… state".
- Cambio propuesto: dibujar la marca con algo que sobrevive, p. ej. `text-decoration: underline 2px; text-underline-offset: 0.35em` en `[aria-current='page']`, o un `border-block-end: 2px solid` (con `border-block-end: 2px solid transparent` en el resto para que no salte).

### A6 · MEDIA · Estado "Cargando…" como región viva en vez de `<progress>`
- `client/src/ui.ts:37-44`, `client/src/styles/components.css:585-592`
- Qué pasa: el spinner es un `div` con `role="status"` y texto. La guía desaconseja regiones vivas para estados intermedios, y en colores forzados los dos colores del borde del spinner pasan al mismo color del sistema, así que el anillo deja de verse girar.
- Guía (accessibility, spinner): "Don't use live regions for interstitial states like 'Loading…'… Use the HTML `<progress>` element"; el spinner de la guía es `<progress aria-label="Loading" class="loading-spinner">` con `forced-color-adjust: none` y `CanvasText`/`Canvas` en `@media (forced-colors: active)`.
- Cambio propuesto:
  ```ts
  return `<div class="state"><progress class="spinner" aria-label="${escapeHtml(message)}"></progress><p class="state-text">${escapeHtml(message)}</p></div>`;
  ```
  con `appearance: none` y los pseudoelementos de la barra ocultos en `.spinner` (los conserva: borde y `rotate`), más el bloque `forced-colors`. Para las tarjetas *skeleton*, el mismo `<progress>` en `.visually-hidden` en lugar de `role="status"`.

### A7 · BAJA · El mensaje de error no dice "Error" de forma accesible
- `client/src/styles/components.css:293-301`, `client/src/views/login.ts:45`
- Qué pasa: el icono es un `::before` sin texto alternativo y los mensajes están redactados como instrucciones ("Escribe tu email."), que no se reconocen como error si no se ve el color.
- Guía (validate-input-after-interaction): "start each message with an error icon that has a text alternative such as 'Error' (the safest choice)".
- Cambio propuesto: `<p class="field-error" id="…"><span class="visually-hidden">Error: </span><span></span></p>` (y que `forms.ts` escriba en el último `span`). No usar `content: … / "Error"`: la guía de contenido generado desaconseja meter texto con significado en `content`.

### A8 · BAJA · Varios detalles de accesibilidad
- `client/src/views/login.ts:44`: la pista "Entre 8 y 72 caracteres." va debajo del campo; la guía pide "place the hint above the input so autocomplete popovers don't cover it".
- `client/src/styles/components.css:692-697` (`.check-list`) y `:475-480` (`.card-list`, si en la 2.5 es un `<ul>`): con `list-style: none` + `display: grid` Safari quita la semántica de lista; la guía: "In that case `role="list"` is required".
- `client/src/styles/base.css:126-133`: `.visually-hidden` sin `margin: -1px; padding: 0; border: 0`; la guía propone `.visually-hidden:where(:not(:focus-within, :active)) { … }` con todo `!important`.
- `client/src/ui.ts:56`, `:67`: `emptyState`/`errorState` siempre usan `<h2>`; si en una vista van dentro de una sección con `<h2>`, se rompe la jerarquía. Propuesta: parámetro `headingLevel = 2`.

## Formularios y autocompletado

### F1 · MEDIA · `autocomplete` del email
- `client/src/views/login.ts:77`
- Qué pasa: `autocomplete="email"`.
- Guía (autofill-sign-in-form, autofill-sign-up-form): "For email inputs use `autocomplete="username"`, since `username` is recognized by password managers… even though you should use `type="email"`".
- Cambio propuesto: `type="email" autocomplete="username"` en login y registro (el resto ya está bien: `current-password` / `new-password`, `required`, `spellcheck="false"`, se puede pegar).

### F2 · BAJA · Botón "Mostrar contraseña"
- `client/src/views/login.ts:80-81`
- Guía: "You should add a Show password toggle". Propuesta: `<button type="button" class="link-button" aria-pressed="false">Mostrar</button>` junto al campo, que cambia `type` entre `password` y `text`. (El enlace "¿Olvidaste la contraseña?" que también pide la guía no aplica: no hay recuperación en el plan.)

## Maquetación y responsive

### L1 · MEDIA · Tarjeta: capa de acciones y estado *hover*
- `client/src/ui.ts:85-101`, `client/src/styles/components.css:389-392`, `:467-473`
- Qué pasa: (a) `z-index: 1` va en el contenedor `.grant-card-actions`, así que el hueco entre botones tapa el enlace estirado y un clic ahí no hace nada; (b) `.grant-card:hover` se activa también al pasar por "Guardar", como si fuera a navegar; (c) las acciones van en un `div`.
- Guía (card): "Elevate interactive elements with `position: relative; z-index: 1`… Target types of elements (e.g. `a, button`)… Do NOT apply `z-index` to entire containers"; "Style the card itself on hover/focus" con `:has(a.card-link:hover)`; acciones en un `<footer>`.
- Cambio propuesto:
  ```css
  .grant-card :is(a:not(.grant-card-link), button, input, select) { position: relative; z-index: 1; }
  .grant-card:has(.grant-card-link:hover) { border-color: var(--color-steel); box-shadow: var(--shadow); }
  ```
  y `<footer class="grant-card-actions">` en `grantCard`.

### L2 · BAJA · Tarjeta adaptada a su contenedor, no al viewport
- `client/src/styles/components.css:375-481`
- Guía (card, css-layout): "Base the layout on the card's available space… make the card the size container (`container-type: inline-size`)". Hoy la tarjeta no tiene reglas por tamaño; cuando la 2.5/2.7 las necesite (p. ej. acciones a la derecha en ancho), hacerlo con `@container`, no con `@media`. Los `@media` de la cabecera (`:91`) y del login (`:666`) son de página y están bien.

### L3 · BAJA · `overflow: hidden` donde solo se quiere recortar
- `client/src/styles/components.css:443` (`.grant-card-snippet`) y `:634` (`.auth-layout`)
- Guía (css-layout): "Don't reach for `overflow: hidden` when you only want to clip"; su ejemplo de `line-clamp` usa `overflow: clip`. Propuesta: `overflow: clip` en los dos.

### L4 · BAJA · Propiedades físicas
- `width`/`max-width`/`height` en `base.css:114-115`, `components.css:16`, `:573`, `:632`, etc.
- Guía (css): "Prefer logical properties" (`inline-size`, `max-inline-size`, `block-size`). Cambio mecánico, sin efecto visual en español.

### L5 · BAJA · Escala de texto del sistema operativo
- `client/index.html:5`
- Guía (respect-os-text-scale): `<meta name="text-scale" content="scale">`. Solo Chrome/Edge 146+, se ignora en el resto. La base ya está preparada: todo en `rem`, `clamp()` con mínimo y máximo en `rem` (máx./mín. ≤ 2,5), `@media` en `rem` y sin `font-size` en `html`.

## CSS moderno y mantenimiento

### C1 · MEDIA · Reducción de movimiento global con `0.01ms !important`
- `client/src/styles/base.css:194-202`
- Qué pasa: anula todas las animaciones y transiciones con `*`. Así también se paran los spinners (el usuario deja de ver que algo está pasando) y las transiciones de color de botones y campos, que no son movimiento.
- Guía (motion): "DO NOT globally apply `animation-duration: 0.01ms;`… handle reduced motion on a case-by-case basis… Keep non-motion transitions (such as `color` or `background-color`)"; spinner: "Slow down the animation significantly rather than stopping it entirely".
- Cambio propuesto: borrar el bloque `*` y poner la regla en cada componente:
  ```css
  .spinner, .button[aria-busy='true']::before {
    animation: spin 0.8s linear infinite;
    @media (prefers-reduced-motion: reduce) { animation-duration: 3s; }
  }
  .skeleton-line { @media (prefers-reduced-motion: no-preference) { animation: shimmer 1.4s ease-in-out infinite; } }
  ```
  Mantener el bloque de `::view-transition-*` (`:204-208`), que es lo que recomienda la guía.

### C2 · MEDIA · `:hover` de los botones también en los desactivados
- `client/src/styles/components.css:152-156` y `:189-193`
- Qué pasa: un botón desactivado (o "Entrando…") cambia de fondo al pasar el ratón.
- Guía (css, "Avoid overmatching"): `button:hover:not(:disabled)`.
- Cambio propuesto: `.button:hover:not(:disabled, [aria-disabled='true']) { … }`.

### C3 · BAJA · Colores sueltos fuera de los tokens
- `client/src/styles/components.css:607` (`#e7ebf0`), `:66`, `:71`, `:168`, `:170`, `:711` (`rgb(255 255 255 / …)`), `client/index.html:17` (`#2c5c8f` en el SVG)
- Guía (css): "DO NOT specify nontrivial styling values inline" / usar tokens. Propuesta: `--color-skeleton-shine`, `--color-on-dark-hover`, `--color-on-dark-active`, `--color-on-dark-border` en `tokens.css`; en el logo, `fill="currentColor"` con `color: var(--color-steel)` en `.brand-mark`.

### C4 · BAJA · Reset global con `*` y capa `utilities` vacía
- `client/src/styles/base.css:3-7`; `client/src/style.css:3`
- Guía (css): "DO NOT use global resets (styles on `*`)… apply reset styles to specific element types". El `box-sizing` con `*` es inocuo aquí (no hay web components); se puede dejar, o limitarlo a `:where(*, *::before, *::after)`, que no cambia el comportamiento. Aparte: `.visually-hidden` y `.stack` son utilidades y podrían ir a `@layer utilities`, que está declarada pero vacía.

### C5 · BAJA · Estilos en línea en `/componentes`
- `client/src/views/components.ts:32-35`, `:46`, `:53`
- Guía (html): "DON'T use inline styles for static design". Es una página de desarrollo, pero las vistas 2.5–2.7 van a copiar de ella: mejor una utilidad `.cluster { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }` en `@layer utilities`. El `style="--stack-space: …"` sí sigue la guía (pasar valores con propiedades personalizadas).

### C6 · BAJA (opcional) · Modo oscuro
- `client/src/styles/tokens.css:5` (`color-scheme: light`)
- Guía (color): "Support light and dark color schemes". Es opcional para un prototipo; los tokens por capas lo dejarían en un bloque `@media (prefers-color-scheme: dark)`. No lo recomiendo antes de la entrega.

## Semántica HTML

### H1 · BAJA (para la 2.5) · Elemento `<search>`
- Guía (html): "use `<search>` to enclose search and filtering mechanisms". El formulario de búsqueda y los filtros de la 2.5 deberían ir dentro de `<search>`.

### H2 · BAJA · Orden del contenido en la tarjeta
- `client/src/ui.ts:87-92`
- El chip de estado y el código BDNS van antes del título. Al saltar por encabezados, el lector de pantalla cae en el título y no oye el estado. Guía (card): el encabezado lleva el enlace y, si hay insignia, la región es un `<header>`. Propuesta: `<header>` con el `<h3>` primero y el chip después (se puede seguir mostrando arriba con `grid-template-areas`, porque el chip no es enfocable).

## Rendimiento

Nada que cambiar: no hay imágenes LCP, fuentes web ni scripts de terceros; `index.html` carga un único módulo. Cachear vistas con `content-visibility: hidden` (faster-spa-view-transitions) no conviene: las rutas son dinámicas (`/grants/:code`) y la guía lo desaconseja sin una estrategia de expulsión. `content-visibility: auto` en listas tampoco hace falta con 50 resultados como máximo.

## View Transitions

### V1 · BAJA · Animaciones paradas dentro de la transición
- `client/src/router.ts:84-90`
- Guía (same-document-transitions): "DO NOT transition elements with active animations… any animations will appear to be paused". Si la vista nueva empieza con el spinner o el *skeleton*, se verán congelados unos 200 ms. Es aceptable; si molesta, dibujar el "Cargando…" sin animación durante la transición o empezar la animación con un pequeño `animation-delay`.

(Lo demás de las View Transitions ya cumple, ver abajo.)

## Ya sigue las prácticas actuales
- Capas en cascada declaradas en orden al principio (`style.css:3`) y tokens en `:root`; sin BEM para pelear especificidad.
- `:user-invalid` / `:user-valid` (no `:invalid`), `:has()` para mostrar el error y ocultar la pista, y el error enlazado en `aria-describedby` solo mientras hay error (no desde el HTML). Al enviar con errores, el foco va al primer campo mal; el botón de enviar no se desactiva hasta que se envía.
- Formularios: `<form>`, `<label for>`, `type="email"`, `required`, `autocomplete` de contraseña correcto, nombre en un solo campo, pegar contraseñas permitido, textos de botón claros ("Entrar", "Crear cuenta").
- `lang="es"`, `viewport` sin bloquear el zoom, `<title>` por página con el nombre del sitio al final, un `<main>`, `<nav aria-label>`, enlace para saltar al contenido con destino `tabindex="-1"`, `aria-current="page"`, SVG decorativos con `aria-hidden`, logo con nombre que incluye el texto visible.
- Tarjeta con enlace estirado en el título (`::after`, un solo punto de tabulación) y foco dibujado en la tarjeta con `:has()`; `<article>` como raíz; recorte del extracto con el trío `-webkit-line-clamp` + `line-clamp`.
- Tipografía fluida con `clamp(rem + vw)` y máximo ≤ 2,5 × mínimo; `text-wrap: balance`/`pretty`; `100dvh`; `@media` con sintaxis de rango en `rem`; `gap` en flex/grid; `rotate`/`translate` individuales en animaciones; `color-mix()` en `srgb` (no en `oklch`).
- Objetivos táctiles de 44 px (36 px el pequeño, por encima de 24 px); contraste AA documentado; borde de campos a 3,6:1 (WCAG 1.4.11).
- View Transitions: detección de `startViewTransition`, sin animación en la primera carga ni con `prefers-reduced-motion`, `::view-transition-*` con `animation: none` en `reduce`, `view-transition-name` único (`page`) y solo en `<main>`, animación de `opacity` + `translate`, y el foco se mueve al contenedor de la página nueva (`tabindex="-1"`) cuando termina la actualización del DOM, como pide la guía.

## Auditoría con axe-core (tarea 4.1, 24 nov)

`axe-core` 4.14.1 instalado por npm como dependencia de desarrollo del cliente (versión exacta), con las reglas de WCAG 2.0, 2.1 y 2.2 A/AA y las *best practices* de axe.

### En los tests (Vitest + jsdom)

`client/tests/a11y.test.ts` abre cada página de la app real (la cabecera, el menú y el pie de `index.html`, y las rutas de `main.ts`) con una API falsa, y falla si axe encuentra alguna violación en el documento entero:

| Página | Estados |
| --- | --- |
| Búsqueda | sin buscar; con 3 resultados (abierta, sin fecha, cerrada) y los filtros abiertos; sin resultados; servicio caído |
| Detalle | con resumen IA, sin sesión; con sesión, una respuesta del asistente y sus fragmentos desplegados; anulada; "Convocatoria no encontrada" |
| Mis ayudas | con guardadas, próximos plazos, alertas y novedades; sin nada guardado |
| Entrar y Crear cuenta | vacíos, y tras enviarlos vacíos (con los errores de cada campo) |
| 404 | "Página no encontrada" |

Un test de control mete un campo sin etiqueta y una imagen sin `alt` y comprueba que axe los detecta, para que la auditoría no pueda pasar en vacío por un fallo de montaje. **Resultado: 0 violaciones**; no ha hecho falta cambiar el cliente.

jsdom no maqueta ni pinta la página, así que el contraste (`color-contrast`) se desactiva en estos tests y se comprueba en un navegador real.

### En Chrome, con datos reales

Con `npm run dev` (Vite reenvía `/api` al gateway de Docker), axe-core se carga en la página desde `/node_modules/axe-core/axe.min.js`, servido por Vite (sin CDN), y se ejecuta con todas las reglas, contraste incluido, en: búsqueda (sin buscar, con resultados y con los filtros abiertos), detalle de 936969 (con resumen y con una respuesta real del asistente de qwen3:8b), 940328 (anulada), `/grants/1`, Mis ayudas (una guardada, una alerta y 20 novedades), Entrar y Crear cuenta (vacíos y con errores) y la 404. **0 violaciones; 0 textos con contraste "por revisar"**; entre 11 y 119 textos con el contraste comprobado en cada página. Usuario de prueba borrado.

Para repetirlo: abrir `http://localhost:5173`, y en la consola de DevTools:

```js
await import('/node_modules/axe-core/axe.min.js'); // define window.axe
(await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations
```

axe detecta automáticamente una parte de los problemas (en torno a un tercio de los criterios de WCAG). El resto (orden del foco, anuncios de los lectores de pantalla, zoom al 200 %, 320 px) se revisó a mano en la 2.8, la 3.3 y la 3.5.
