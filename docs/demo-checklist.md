# Demo checklist (task 4.5)

For the rehearsal on 12–13 Dec 2026 and the demo itself. Commands are for PowerShell, from the
`src/` folder. Tick each box in a copy of this file, not here.

## Before the rehearsal (12 Dec)

- [ ] **Final export of the demo data (task 4.4b)**, after a successful load that day:
      `docker compose exec ingestion-worker python -m worker.demo_data --export --on 2026-12-15`,
      then commit `src/demo/grants.json.gz`.
- [ ] Check the queries and questions below again on that day's data, and replace any that no
      longer give a good result (calls close, and new ones arrive).
- [ ] **Rehearse from a clean clone** in another folder, following only `src/README.md`: `git clone`, `cd grantlens/src`,
      `Copy-Item .env.example .env`, a new `JWT_SECRET`, `LLM_PROVIDER=ollama` (the example has `none`), `docker compose --profile ollama up -d --build`,
      the demo data (`worker.demo_data --load`) and `ollama pull qwen3:8b` if the model volume is new.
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
- [ ] Prepare a demo account (for example `demo@grantlens.test`), with two saved grants, one alert
      ("becas para estudiantes universitarios") and its new matches after "Comprobar ahora".
      Keep its password out of the slides and the video.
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
- [ ] Browser: a private window at <http://localhost:8080>, zoom at 125 % so the room can read it,
      notifications and other apps closed, the second tab on <http://localhost:8080/api/docs>.
- [ ] Log in with the demo account in the private window.
- [ ] Do one search and one assistant question as a warm-up (the first real answer is slower).

## Searches that work (checked 25 Nov 2026, re-check on 12 Dec)

From [search-eval.md](search-eval.md); all of them are in the demo data.

| Query | Filters | What to show |
| --- | --- | --- |
| ayudas para el comedor escolar y los libros de texto de mis hijos | — | 5 of 5 relevant: book and school-material grants |
| ayudas para asociaciones que organizan festivales y actividades culturales | ¿Quién la solicita? = Asociación | Cultural grants for associations |
| Ayudas al alquiler de vivienda para jóvenes (home page example) | — | Rent grants for young people |
| subvención a empresas por contratar a personas desempleadas | — | Hiring grants |
| Quiero montar mi propio negocio (home page example) | — | First result: self-employment grants (935373). Lowest score of the examples: a good moment to explain scores |
| xqzwv plutonio marciano | — | "No hay resultados claros" and "Ver resultados aproximados" (task 4.2) |

Avoid in the demo: Erasmus in the Basque Country and young farmers (there is no matching data, see
search-eval.md), and "fútbol" or "metro de Madrid" (off-topic, but they still get results).

## Questions for the assistant (checked 25 Nov 2026)

Each call is in the demo data and has no deadline date, so it stays open. Answers from `qwen3:8b`,
4–16 s for the whole answer (the text starts appearing in 1–2 s).

| Grant | Question | Expected answer |
| --- | --- | --- |
| 936415, books and school material (Remolinos) | ¿Quién puede pedir la ayuda? | Parents or legal guardians of a pupil of the school, with the fragment cited |
| 936415 | ¿Qué hay que presentar con la solicitud? | Form, ID, family book, invoices… with four citations |
| 935373, self-employment (Castilla y León) | ¿Cuánto dinero dan? | 1,500,000 € in total [1] |
| 935373 | Tengo 30 años y estoy en paro, ¿cumplo los requisitos? | **No verdict**: it lists the requirements (RETA, activity started in 2026…). Show the notice "Orientación, no asesoramiento legal" |
| 939400, rent for young people (Iurreta) | ¿Hasta qué edad se puede pedir? | "La convocatoria no lo especifica." (true: the text gives no age) |

Then open "Fragmentos de la convocatoria usados" to show where the answer comes from.

## Demo script (suggested order)

1. The problem and the architecture: the diagram in the README, `/api/docs` (two services, one spec,
   the lock on protected routes) and, if there is time, the same search in GraphiQL (`/graphiql/`).
2. Search: the comedor query, then filters, then "xqzwv" for the minimum score.
3. Detail: the AI summary and its label, the official link.
4. Log in: "Convocatorias para ti" on the home page (the reason of each one; "Editar mi perfil"
   and change an interest), then save, Mis ayudas (status, notes, deadlines), alerts and
   "Comprobar ahora".
5. Assistant: two questions, including the eligibility one.
6. Quality: tests (`npm test`, `pytest`), the search evaluation and the accessibility audit.

## Plan B

| What fails | What to do |
| --- | --- |
| The BDNS does not answer, or the data is old | `docker compose exec ingestion-worker python -m worker.demo_data --load` (about 3 min). Everything else works the same |
| Ollama or the GPU fails | Summaries are already stored and still show. For the assistant, show the backup video, or switch to `LLM_PROVIDER=gemini` with a key in `.env` (`LLM_MODEL` can stay as it is: `qwen3:8b` is ignored for Gemini) and `docker compose up -d search-service` (prepare and test the key beforehand; Gemini answered a real summary in 1.6 s on 1 Dec) |
| Docker does not start, or the laptop fails | Play the backup video |
| The network of the room blocks something | Nothing in the demo needs the network once the stack is up and the models are downloaded |
| GraphiQL does not open or looks wrong | It is served locally (`/graphiql/`), with no CDN. If it still fails, show the same query from the terminal with the PowerShell or curl example of [graphql.md](graphql.md) |

## Backup video

- [ ] Record the whole demo script above on 13 Dec (Windows: Xbox Game Bar, `Win+Alt+R`, or OBS),
      at 1080p, with the browser zoom of the demo.
- [ ] Use the demo account, not a real one; no `.env`, keys or passwords on screen.
- [ ] Watch it once from start to end, and keep it on the laptop **and** on a USB stick or cloud
      drive.

## After the demo: hand-in

- [ ] Confirm the date with the teacher (Tuesday 15 or Wednesday 16 Dec, see PLAN.md section 9).
- [ ] **Make the repository public** (GitHub → Settings → General → Danger Zone → Change visibility)
      or invite the teacher, and update the line "The repository is private during the course" in
      the README.
- [ ] Before making it public, check the history has no secrets: `.env` was never committed
      (`git log --all -- .env` must print nothing).
- [ ] Check that the README renders well on GitHub, the diagram included, and that the clone URL in
      it works for someone without access to the private repository.
