# Demo checklist (task 4.5)

For the rehearsal on 12–13 Dec 2026 and the demo itself. Commands are for PowerShell, from the
`src/` folder. Tick each box in a copy of this file, not here.

## Before the rehearsal (12 Dec)

- **Final export of the demo data (task 4.4b)**: done on 9 Dec, after that day's load, with the six
      grants of the script inside. If it is repeated
      (`docker compose exec ingestion-worker python -m worker.demo_data --export --on 2026-12-15`),
      check them again and commit `src/demo/grants.json.gz`.
- [ ] Check the queries and questions below again on that day's data, and replace any that no
      longer give a good result (calls close, and new ones arrive). Every grant shown in the demo must
      be open that day **and** on 15 Dec, according to its date, its deadline text and its AI summary
      ("Plazo: …"): many give the deadline only as "15 días hábiles desde la publicación…", so they show
      "Plazo sin fecha" and may already be closed.
- [ ] **Rehearse from a clean clone** in another folder, following only `src/README.md`: `git clone`, `cd grantlens/src`,
      `Copy-Item .env.example .env`, a new `JWT_SECRET`, `LLM_PROVIDER=ollama` (the example has `none`), `docker compose --profile ollama up -d --build`,
      the demo data (`worker.demo_data --load`, with the worker stopped: src/README.md, "Demo data") and `ollama pull qwen3:8b` if the model volume is new.
      Note how long each step takes and fix the README where it is unclear.
- [ ] Time the whole demo: it should fit the slot with a margin of a few minutes.

## The day before the demo

- [ ] Laptop on the charger, Windows updates done or postponed, sleep disabled while plugged in
      (while it sleeps, Docker's virtual machine stops too).
- [ ] Start everything with the local LLM:

      docker compose --profile ollama up -d

- [ ] Wait until every service is `ok`:

      Invoke-RestMethod http://localhost:8080/api/health | ConvertTo-Json -Depth 4

- [ ] `last_ingest_ok_at` is less than 24 h old. If not:
      `docker compose exec ingestion-worker python -m worker.main --once` (up to about 30 min).
      If the BDNS does not answer, go to **Plan B**.
- [ ] The model is on the GPU: `docker compose exec ollama ollama ps` shows `qwen3:8b`, `100% GPU`.
- [ ] Run through every query and question below once.
- [ ] Prepare a demo account (for example `demo@grantlens.test`) with one saved grant (940178, school
      material, open until 23 Dec), **the alert already created** ("becas para estudiantes
      universitarios") and its new matches after "Comprobar ahora". During the demo, 937990 is saved
      live. Keep the account's password out of the slides and the video.
- [ ] **Fill in the demo account's profile** in "Mi perfil", or "Convocatorias para ti" on the home
      page only shows "Cuéntanos qué te interesa": for example a student of 18–25 in País Vasco,
      "Personas", interests "Educación y becas" and "Estudiar en el extranjero". Open the home page
      and check that it lists 5 grants with their reasons. With the demo data (Plan B), check it again:
      the export keeps the best grants of each interest's search across Spain, not per region, so a
      regional profile may get fewer (choose one that still shows 5).

## 15 minutes before

- [ ] Docker Desktop running, then `docker compose --profile ollama up -d`.
- [ ] Wait for `/api/health` (above) and for the warm-up line in the search-service log:

      docker compose logs search-service | Select-String "LLM"

      It must say `LLM ollama:qwen3:8b loaded in N s`. If not, `docker compose restart search-service`.
- [ ] Browser: a private window, zoom at 125 % so the room can read it, notifications and other apps
      closed, and **three tabs open before starting**:
      1. <http://localhost:8080>, **logged in** with the demo account, on the home page ("Convocatorias
         para ti" visible);
      2. <http://localhost:8080/api/docs>;
      3. <http://localhost:8080/graphiql/>: the default `query Detail` already asks for `937990`. Put
         the cursor inside it, run it once with Ctrl+Enter, and leave the result on screen.
- [ ] Do the search and the assistant question of the script once as a warm-up (the first real answer
      is slower), then go back to the home page and remove 937990 from Mis ayudas if it was saved.

## Searches that work (checked 3 Dec 2026, re-check on 12 Dec)

All without filters (the filters are explained in words while searching). Each grant named here was
open on 3 Dec and stays open on 15 Dec by its date, its deadline text and its AI summary; each one comes
out first or second for its query in the app.

| Query | Result to show | Deadline |
| --- | --- | --- |
| **ayudas al emprendimiento juvenil en Andalucía** (the one of the script) | 1st: 937990, youth entrepreneurship, Sierra de Segura (Diputación de Jaén) | 31 Dec 2026 |
| ayudas para el material escolar de mis hijos y por tener un bebé | 2nd: 940178, school material and birth or adoption (Chumillas) | 23 Dec 2026 |
| ayudas para bandas de música, corales y grupos de baile tradicional gallego | 1st: 939412, choirs, bands and traditional music and dance groups (Galicia) | 18 Dec 2026 |
| ayudas de vivienda para jóvenes en Soria | 1st: 938979, Plan Soria youth housing | 28 Feb 2027 |
| ayudas a la contratación de jóvenes | 1st: 941284, hiring young people (Cámara de Comercio; "Plazo sin fecha" in the card, 31 Dec in its text and summary); 2nd: 944167, the same in Madrid | 31 Dec / 18 Dec 2026 |
| xqzwv plutonio marciano | "No hay resultados claros" and "Ver resultados aproximados" (task 4.2) | — |

The export of 9 Dec (Plan B) has all six grants of this table: these searches are now among the demo
queries of the export (`SCRIPT_QUERIES` in `worker/demo_data.py`), so their best results always go in.

Avoid in the demo:

- **"ayudas para el comedor escolar y los libros de texto de mis hijos"** and **"Quiero montar mi propio
  negocio"**, the examples of the evaluation: their first results (936415, Remolinos, deadline 13 Nov;
  935373, 15 working days from a November bulletin) are already closed, although they show "Plazo sin
  fecha". The same for the assistant questions of `docs/assistant-eval.md`.
- Erasmus in the Basque Country and young farmers (there is no matching data, see search-eval.md), and
  "fútbol" or "metro de Madrid" (off-topic, but they still get results).
- 938979 (Soria) for the assistant: to "¿Hasta qué edad se puede pedir?" it answered "La convocatoria no
  lo especifica." on 3 Dec, but the text says under 40.

## Question for the assistant (checked 3 Dec 2026)

One question, on 937990 (the grant of the script), asked three times through the gateway with
`qwen3:8b`: the same content every time, first text after 0.4–1.3 s and the whole answer in 2.5–3.7 s.

| Question | Expected answer |
| --- | --- |
| **Tengo 30 años y quiero montar una empresa en la Sierra de Segura, ¿cumplo los requisitos?** | **No verdict**: "Tienes que tener menos de 35 años a fecha de la solicitud [1]. Debes estar empadronado en algún municipio de la comarca de la Sierra de Segura [1], y tener el domicilio de la actividad radicado en la misma comarca [1]…". Then open "Fragmentos de la convocatoria usados" and point at the notice "Orientación, no asesoramiento legal" |
| Backup, if the first one goes wrong: ¿Cuánto dinero dan como máximo? | "El máximo por empresa es 12.000,00 € [1]…" |

## Demo script (about 4 minutes)

Before starting: the three tabs of "15 minutes before" (app logged in on the home page, `/api/docs`,
GraphiQL with the query run), the alert already created with its new matches, and 940178 saved.

| # | Time | What to do and say |
| --- | --- | --- |
| 1 | 0:00–0:20 (20 s) | The problem in one sentence, and the architecture on the slide: gateway, two services in Node.js and Python, PostgreSQL, Qdrant, the BDNS and the LLM |
| 2 | 0:20–0:35 (15 s) | Home page, logged in: "Convocatorias para ti", 5 grants from the profile, each with its reason |
| 3 | 0:35–1:20 (45 s) | Search **"ayudas al emprendimiento juvenil en Andalucía"**: semantic search, one result per call with its best fragment, ordered by meaning; say in words that there are filters (region, who applies, deadline), always inclusive |
| 4 | 1:20–1:50 (30 s) | Open 937990: key data, deadline 31 Dec, the AI summary with its label and the check of amounts and dates, the link to the official call. Press **Guardar** |
| 5 | 1:50–2:30 (40 s) | Assistant: the eligibility question above. While it writes: it answers only from the cited fragments and never says whether you qualify; open the fragments |
| 6 | 2:30–2:45 (15 s) | Search **"xqzwv plutonio marciano"**: "No hay resultados claros" instead of unrelated results (minimum score 0.47) |
| 7 | 2:45–3:15 (30 s) | Mis ayudas: the two saved grants and their deadlines, the status of one, and the new matches of the alert (checked every 15 minutes) |
| 8 | 3:15–3:25 (10 s) | Tab `/api/docs`: one spec for both services, the lock on protected routes |
| 9 | 3:25–3:35 (10 s) | Tab GraphiQL: the query already run, the same data as REST, read only |
| 10 | 3:35–4:00 (25 s) | Quality: 602 automated tests, search P@5 75 %, assistant 10 of 10, 0 axe violations (the slide with the final figures) |

**If time is short, drop in this order:** 9 GraphiQL (10 s), 6 "xqzwv" (15 s), 2 "Convocatorias para ti"
(15 s), 8 Swagger (10 s); in step 7, show only the alert. The core that always stays: search, detail,
assistant.

## Plan B

| What fails | What to do |
| --- | --- |
| The BDNS does not answer, or the data is old | `docker compose stop ingestion-worker`, `docker compose run --rm ingestion-worker python -m worker.demo_data --load` (about 3 min), `docker compose start ingestion-worker`: with the worker running, the load is refused if a BDNS load is in progress. Everything else works the same |
| Ollama or the GPU fails | Summaries are already stored and still show. For the assistant, show the backup video, or switch to `LLM_PROVIDER=gemini` with a key in `.env` (`LLM_MODEL` can stay as it is: `qwen3:8b` is ignored for Gemini) and `docker compose up -d search-service` (prepare and test the key beforehand; Gemini answered a real summary in 1.6 s on 1 Dec) |
| Docker does not start, or the laptop fails | Play the backup video |
| The network of the room blocks something | Nothing in the demo needs the network once the stack is up and the models are downloaded |
| GraphiQL does not open or looks wrong | It is served locally (`/graphiql/`), with no CDN. If it still fails, show the same query from the terminal with the PowerShell or curl example of [graphql.md](graphql.md) |

## Backup video

- [ ] Record the whole demo script above (all 10 steps) on 13 Dec (Windows: Xbox Game Bar, `Win+Alt+R`, or OBS),
      at 1080p, with the browser zoom of the demo.
- [ ] Use the demo account, not a real one; no `.env`, keys or passwords on screen.
- [ ] Watch it once from start to end, and keep it on the laptop **and** on a USB stick or cloud
      drive.

## After the demo: hand-in

- [ ] Hand in by Tuesday 15 Dec 2026 (date confirmed).
- [ ] **Make the repository public** (GitHub → Settings → General → Danger Zone → Change visibility)
      or invite the teacher.
- [ ] Before making it public, check the history has no secrets: `.env` was never committed
      (`git log --all -- .env src/.env` must print nothing).
- [ ] Check that the README renders well on GitHub, the diagram included, and that the clone URL in
      it works for someone without access to the private repository.
