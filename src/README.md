# GrantLens

Discover Spanish public grants, scholarships and subsidies (*ayudas, becas y subvenciones*) by describing your situation in natural language: "soy estudiante de máster en Bilbao y quiero irme de Erasmus". GrantLens searches the open calls of the national grants database (BDNS) by meaning, not by keywords, and shows each one with a plain-language summary written by an LLM.

Individual project for the DASW course (Universidad de Deusto, 2026). It is a working prototype, not a production service. The plan, the decisions and the progress log are in [PLAN.md](../PLAN.md).

> **Orientation, not legal advice.** The AI summaries and the assistant's answers are generated automatically from the official text and can be wrong. Always check the official call before applying.

![Search results for "ayudas para el comedor escolar y los libros de texto de mis hijos"](../docs/screenshots/readme/search.png)

## In short

All the commands in this file are run from this `src/` folder.

| You need to know | Where |
| --- | --- |
| Software needed | [Requirements](#requirements) |
| Services to start | [Architecture](#architecture) (7 containers, 1 optional) |
| Dependencies to install | With Docker, none: the images install them. Without Docker: [Dependencies per service](#dependencies-per-service) |
| How to start the backend | [Quick start](#quick-start-windows-powershell), or [Running without Docker](#running-without-docker) |
| How to open the client | <http://localhost:8080> once it is up ([Quick start](#quick-start-windows-powershell)) |
| How to try the APIs | REST in <http://localhost:8080/api/docs>, GraphQL in <http://localhost:8080/graphiql/>: [Trying the APIs](#trying-the-apis) |
| Environment variables | [Environment variables](#environment-variables) and [`.env.example`](.env.example) |
| No GPU, no Ollama? | [Without a GPU (Sin GPU)](#without-a-gpu-sin-gpu): `LLM_PROVIDER=none` with the demo data |

## Contents

- [Features](#features)
- [Architecture](#architecture)
- [Requirements](#requirements)
- [Quick start (Windows, PowerShell)](#quick-start-windows-powershell)
- [What happens the first time](#what-happens-the-first-time)
- [Demo data: start in minutes, without the BDNS](#demo-data-start-in-minutes-without-the-bdns)
- [Trying the APIs](#trying-the-apis)
- [Environment variables](#environment-variables)
- [AI summaries and the assistant (LLM)](#ai-summaries-and-the-assistant-llm)
  - [Without a GPU (Sin GPU)](#without-a-gpu-sin-gpu)
- [Dependencies per service](#dependencies-per-service)
- [Running without Docker](#running-without-docker)
- [Client development with hot reload](#client-development-with-hot-reload)
- [Tests](#tests)
- [Data sources](#data-sources)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)
- [Credits](#credits)

## Features

**Semantic search.** Describe what you need in your own words. Filters for region (national calls are always included), who applies, deadline and closed calls. Results are ordered by similarity, with the most relevant fragment of each call. If no call is close enough, the app says so instead of showing unrelated results, and lets you see the closest ones marked as "Poco relevante". A call registered several times in the BDNS (one per line or aid regime) appears once, with "y 2 más de la misma convocatoria", and its detail links to the others.

![No clear results for a query that no grant answers](../docs/screenshots/readme/no-clear-results.png)

**Grant detail with an AI summary.** Key facts (deadline, budget, region, beneficiaries), the official extract and links to the official call. Calls with an official text have a five-line summary (what it is, for whom, how much, deadline, key requirements), labelled as AI-generated. Before a summary is saved, every amount and date in it is checked against the official text.

![Grant detail with its AI summary](../docs/screenshots/readme/detail.png)

**Assistant "¿Cumplo los requisitos?"** For logged-in users: ask a question about one call and get an answer, streamed as it is written, built only from the most relevant fragments of its official text (RAG). The answer cites those fragments, which can be opened, and never says whether you qualify. It needs an LLM (see [Without a GPU](#without-a-gpu-sin-gpu)); without one, its panel says it is not active.

![The assistant answering a question about a grant](../docs/screenshots/readme/assistant.png)

**Convocatorias para ti.** Logged-in users fill in "Mi perfil" (interests from a fixed list of 13, region, who applies and age range) and the home page shows the 5 open calls that fit best, each with the reason ("Por tu interés en Cultura · En País Vasco"). Each interest has a search written by hand in the words of an official call; no LLM is involved and the profile never leaves the two services. Without a region, only calls of the State are recommended.

**Mis ayudas.** Save calls, track their status (interesada, solicitando, solicitada, descartada), keep notes and see the deadlines of the next 30 days. **Alerts:** save a search and GrantLens checks the new calls every 15 minutes (daily or weekly per alert); new matches appear in Mis ayudas and as a counter in the header.

![Mis ayudas with new alert matches, upcoming deadlines and saved grants](../docs/screenshots/readme/dashboard.png)

**REST API with OpenAPI 3.** Everything the web client does goes through the documented API at <http://localhost:8080/api/docs>.

**GraphQL, read only.** The same search and grant detail as GraphQL at `/api/graphql`, with the same results as the REST API (tested on the 10 evaluation queries). Explore it with GraphiQL at <http://localhost:8080/graphiql/>, which is served locally, so it also works without the internet. Schema and examples: [docs/graphql.md](../docs/graphql.md).

![Swagger UI of the GrantLens API](../docs/screenshots/readme/api-docs.png)

Also: accessible interface (WCAG 2.2 AA, checked with axe-core and by hand: keyboard only, screen reader announcements, 320 px and 200 % text), nightly data updates that catch up after the computer was off, and the same error format in every service.

## Architecture

Microservices behind an API gateway. The browser only talks to the gateway, and each service owns its database.

```mermaid
flowchart LR
  browser["Browser<br/>SPA · HTML5 + TypeScript"]

  subgraph docker["Docker network · only the gateway publishes a port"]
    gateway["gateway :8080<br/>Node.js · Fastify<br/>single entry point<br/>JWT · rate limit"]

    subgraph services["Services"]
      users["users-service<br/>Node.js · Fastify"]
      search["search-service<br/>Python · FastAPI"]
      worker["ingestion-worker<br/>Python · APScheduler"]
    end

    subgraph data["Data"]
      usersdb[("users-db<br/>PostgreSQL")]
      subgraph grantsdata["grants data"]
        grantsdb[("grants-db<br/>PostgreSQL")]
        qdrant[("Qdrant<br/>vectors")]
      end
    end
  end

  subgraph external["External"]
    llm["LLM, optional<br/>Ollama (local) or<br/>Gemini / Claude API"]
    bdns["BDNS API<br/>infosubvenciones.es"]
  end

  browser -->|HTTP| gateway
  gateway -->|REST| users
  users -->|SQL| usersdb
  gateway -->|REST| search
  search -->|"SQL / vectors"| grantsdata
  gateway ~~~ worker
  worker -->|"SQL / vectors"| grantsdata
  qdrant ~~~ bdns
  search -.-> llm
  worker -.-> llm
  worker -->|HTTPS| bdns
```

Arrows go from the caller to the service it calls. Not drawn, to keep the columns tidy: users-service also calls search-service over REST (`POST /internal/match` to check the alerts, `POST /internal/recommend` for "Convocatorias para ti"). The LLM is optional: Ollama runs in the optional `ollama` container (`--profile ollama`) or on the host, or the services call the Gemini or Claude API.

| Service | Technology | Port | What it does |
| --- | --- | --- | --- |
| `gateway` | Node.js 24, Fastify 5 | **8080** (the only public port) | Single entry point: serves the SPA, forwards `/api/*` to the services, checks the JWT on protected routes and sends the user id as `X-User-Id`, rate limits, and joins the OpenAPI specs of both services in `/api/docs` |
| `users-service` | Node.js 24, Fastify 5, PostgreSQL | 3001 (internal) | Accounts (bcrypt + JWT), profile, saved grants, alerts and the 15-minute alert job |
| `search-service` | Python 3.12, FastAPI, sentence-transformers, Qdrant | 8000 (internal) | Semantic search, grant detail, the RAG assistant and `/internal/match` for alerts |
| `ingestion-worker` | Python 3.12, APScheduler, httpx, pypdf | none (not a REST service) | Downloads the BDNS calls every night, normalises them, extracts PDF text, embeds the text into Qdrant and writes the AI summaries |
| `users-db`, `grants-db` | PostgreSQL 16 | internal | One database per owner: users-service, and search-service + ingestion-worker |
| `qdrant` | Qdrant 1.20 | internal | One vector per text fragment (768 dimensions, cosine) |
| `ollama` | Ollama, `qwen3:8b` | internal | Optional local LLM; only with `--profile ollama` |

The web client (`client/`) is a single-page app in TypeScript without a framework, built with Vite. The gateway image builds it, so `docker compose up --build` is enough. Design decisions and the BDNS mapping: [docs/architecture.md](../docs/architecture.md).

## Requirements

- **Docker Desktop** (Windows or macOS) or Docker Engine with Compose v2 (Linux). On Windows, with the WSL 2 backend.
- **Disk:** about **10 GB** without the local LLM (images about 5.5 GB, embedding model 1.1 GB, data about 1 GB after the first load), and about **22 GB** with it (the Ollama image is 8.5 GB and the model 5 GB). Docker's build cache grows on top of that.
- **Memory:** 8 GB of RAM for Docker is enough without the local LLM.
- **Internet access** to `www.infosubvenciones.es` (the BDNS API) and to Hugging Face, which serves the embedding model the first time.
- **Optional, for AI summaries and the assistant:** an NVIDIA GPU with 8 GB of VRAM for the local model, **or** a Gemini or Claude API key. Without either, everything else works.
- **Optional, for the tests or [running without Docker](#running-without-docker):** Node.js 24 (LTS) with npm, and Python 3.12 or newer (3.13 also works). Without Docker you also need PostgreSQL 16 and Qdrant 1.20.

## Quick start (Windows, PowerShell)

```powershell
git clone https://github.com/MikelOyarzabal/grantlens.git
```
```powershell
cd grantlens\src
```
```powershell
Copy-Item .env.example .env
```

Set your own `JWT_SECRET` in `.env` (the services refuse to start without one, and `change-me` is only for trying it out). This prints a random one to paste:

```powershell
$b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```

The example starts with `LLM_PROVIDER=none`, which works on any computer: the AI summaries already stored (for example those of the [demo data](#demo-data-start-in-minutes-without-the-bdns)) are shown, and the assistant says it is not active. To use the assistant, change only `LLM_PROVIDER` to `ollama` or `gemini` (see [AI summaries and the assistant](#ai-summaries-and-the-assistant-llm)); `LLM_MODEL` can stay empty. Then start everything:

```powershell
docker compose up -d --build
```

or, with the local LLM on an NVIDIA GPU (and `LLM_PROVIDER=ollama` in `.env`):

```powershell
docker compose --profile ollama up -d --build
```

When it is up:

| URL | What it is |
| --- | --- |
| <http://localhost:8080> | Web client |
| <http://localhost:8080/api/docs> | API documentation (Swagger UI) |
| <http://localhost:8080/graphiql/> | GraphQL explorer (GraphiQL) for `/api/graphql` |
| <http://localhost:8080/api/health> | Status of every service, and `last_ingest_ok_at` (end of the last successful data load). `status` is `ok`, `error` (a service is down, HTTP 503) or `degraded` (everything works, but the last successful data load is more than 48 h old or there has been none yet; `warnings` says which) |

Wait until all services are `ok`:

```powershell
Invoke-RestMethod http://localhost:8080/api/health | ConvertTo-Json -Depth 4
```

To stop it, keeping all the data:

```powershell
docker compose stop
```

**Never run `docker compose down -v`**: `-v` deletes the volumes, that is, both databases, the vectors, the AI summaries (hours of GPU work) and the downloaded models. `docker compose down` without `-v` is safe.

## What happens the first time

A fresh clone has empty databases, so the first start does more work than the following ones:

1. **Models.** search-service and the ingestion worker download the embedding model (`paraphrase-multilingual-mpnet-base-v2`, 1.1 GB) into the shared `hf-cache` volume. With the `ollama` profile, the LLM is not downloaded automatically: run `ollama pull` once (below).
2. **First data load.** The worker sees that `grants` is empty and loads the calls of the last `INGEST_INITIAL_DAYS` days (30): about 6,000 entries in the BDNS list, of which about 1,600 are competitive calls, at 1 request per second. Then it extracts the text of the PDFs of the calls that have no official extract, embeds everything into Qdrant and writes the first AI summaries. **This takes about 2 to 3 hours.** The searches return nothing until the embedding step at the end of the load.
3. **AI summaries.** At most `SUMMARY_LIMIT_PER_RUN` (50) per load, so the rest are written in the following nightly loads (or by hand, see below). About 4 s each on an RTX 4060.

To try it sooner, load the [demo data](#demo-data-start-in-minutes-without-the-bdns), or set `INGEST_INITIAL_DAYS=7` in `.env` before the first start (about 400 calls, under an hour). Follow the progress with:

```powershell
docker compose logs -f ingestion-worker
```

After that, the worker reloads the last 14 days every night at 3:00 (`INGEST_CRON`). It checks every 15 minutes whether a successful load happened in the last 24 hours and, if not (the computer was off or asleep at 3:00), starts one. BDNS responses are cached on disk in `ingestion-worker/.cache/bdns`, so a repeated load mostly reads the cache. To run a load now:

```powershell
docker compose exec ingestion-worker python -m worker.main --once
```

### Demo data: start in minutes, without the BDNS

The repository includes a snapshot of 400 grants ([demo/](demo/README.md)) with their official texts and AI summaries. Loading it skips the 2–3 hour first load, and works without the BDNS and without an LLM.

On a fresh install the worker starts its first BDNS load as soon as it starts, and the demo data cannot be loaded while a load is running (`An ingestion run is in progress`). So stop the worker, load the demo data in a one-off container, and start the worker again:

```powershell
docker compose stop ingestion-worker
```
```powershell
docker compose run --rm ingestion-worker python -m worker.demo_data --load
```
```powershell
docker compose start ingestion-worker
```

The second command embeds the grants into Qdrant again, which takes about 3 minutes on a CPU (the first time it also downloads the embedding model, if search-service has not done so yet); search works when it finishes. Stopping the worker interrupts its first load, which is safe: the grants it had already saved stay, and when the worker starts again it marks that load as interrupted and starts a new one in the background. `/api/health` keeps `last_ingest_ok_at` empty (it only counts real BDNS loads) until such a load finishes: if the BDNS answers, it adds the newest calls; if not, it retries every hour and the demo data stays as it is.

> **`degraded` after loading the demo data is normal.** Until the first real load from the BDNS finishes, `/api/health` answers HTTP 200 with `"status": "degraded"`, `"last_ingest_ok_at": null` and the warning `"No hay ninguna carga de datos correcta todavía"`. Every service is `ok` and the whole app works (search, detail, summaries, login, saved grants, alerts, APIs): `degraded` only says that the data has not come from a real BDNS load yet. It turns to `ok` by itself when the worker's first load finishes (2–3 hours for the first 30 days), or never if the BDNS cannot be reached, which is fine for a demo. Only `error` (HTTP 503) means a service is down.

## Trying the APIs

Both APIs go through the gateway, the only public entry point.

**REST (OpenAPI 3).** <http://localhost:8080/api/docs> (Swagger UI) lists every public route of both services, with their parameters, responses and errors; the spec itself is at `/api/openapi.json`. Public routes can be tried directly with "Try it out". For the protected ones (padlock icon): run `POST /api/auth/register` (or `/api/auth/login`), copy the `token` from the response, press **Authorize** and paste it. From PowerShell:

```powershell
Invoke-RestMethod "http://localhost:8080/api/grants/search?q=becas para estudiar música&limit=3" | ConvertTo-Json -Depth 5
```
```powershell
$login = Invoke-RestMethod -Method Post http://localhost:8080/api/auth/register -ContentType "application/json" -Body '{"email":"prueba@example.com","password":"una-contrasena","name":"Prueba"}'
```
```powershell
Invoke-RestMethod http://localhost:8080/api/me -Headers @{ Authorization = "Bearer $($login.token)" }
```

**GraphQL (read only).** <http://localhost:8080/graphiql/> opens GraphiQL with two example queries: press Ctrl+Enter (or the run button) and choose `Search` or `Detail`, and open the documentation explorer to see the schema (`searchGrants` and `grant`). The endpoint is `POST /api/graphql`. Schema, examples and limits: [docs/graphql.md](../docs/graphql.md).

```powershell
$body = @{ query = '{ searchGrants(q: "ayudas para el comedor escolar", limit: 3) { results { bdnsCode title score } } }' } | ConvertTo-Json
```
```powershell
Invoke-RestMethod -Method Post http://localhost:8080/api/graphql -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Depth 6
```

The rate limit is 100 requests per minute per IP, 10 per minute on `/api/auth/*` and on the assistant; above it the API answers 429.

## Environment variables

Docker Compose reads them from `src/.env` (copy [`.env.example`](.env.example), which has a comment for each one). **`.env` is never committed** (it is in `.gitignore`), and no API key goes in the repository. Without Docker, the services do not read `.env`: set the variables in the shell (see [Running without Docker](#running-without-docker)).

| Variable | Used by | Default / example | What it is |
| --- | --- | --- | --- |
| `GATEWAY_PORT` | gateway | `8080` | The only public port |
| `JWT_SECRET` | gateway, users-service | none: **required** | Key that signs and checks the JWT; the same in both services |
| `JWT_EXPIRES_IN` | users-service | `7d` | How long a login lasts |
| `USERS_SERVICE_URL`, `SEARCH_SERVICE_URL` | gateway (and users-service, the second) | `http://users-service:3001`, `http://search-service:8000` | Where the services are |
| `CLIENT_DIR` | gateway | set by its Dockerfile | Folder of the built client; without it the gateway serves only the API |
| `PORT` | users-service | `3001` | Set by `docker-compose.yml` |
| `USERS_DB_URL` | users-service | `postgres://grantlens:grantlens@users-db:5432/users` | users-db |
| `GRANTS_DB_URL` | search-service, worker | `postgresql://grantlens:grantlens@grants-db:5432/grants` | grants-db |
| `QDRANT_URL` | search-service, worker | `http://qdrant:6333` | Vector database |
| `EMBEDDING_MODEL` | search-service, worker | `sentence-transformers/paraphrase-multilingual-mpnet-base-v2` | Changing it re-embeds every grant on the next load |
| `SEARCH_MIN_SCORE`, `MATCH_MIN_SCORE`, `RECOMMEND_MIN_SCORE` | search-service | `0.47`, `0.55`, `0.55` | Minimum scores of the search, the alerts and the recommendations ([docs/search-eval.md](../docs/search-eval.md)) |
| `QUERY_REWRITE` | search-service | `false` | Query rewriting with the LLM: evaluated and not adopted |
| `QUERY_REWRITE_BELOW` | search-service | `0.60` | With `QUERY_REWRITE=true`, only searches whose best score is below this are rewritten |
| `LLM_PROVIDER` | search-service, worker | `none` in the example | `ollama`, `gemini`, `anthropic` or `none` ([below](#ai-summaries-and-the-assistant-llm)) |
| `LLM_MODEL` | search-service, worker | empty = the provider's default | Model name. A name of another provider (e.g. `qwen3:8b` with `gemini`) is ignored with a warning in the log, and the default is used |
| `OLLAMA_URL`, `OLLAMA_KEEP_ALIVE` | search-service, worker | `http://ollama:11434`, `1h` | Only with `ollama` |
| `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` | search-service, worker | empty | Only with `gemini` / `anthropic`. Your own key, only in `.env` |
| `BDNS_BASE_URL` | worker | `https://www.infosubvenciones.es/bdnstrans/api` | BDNS API |
| `BOE_BASE_URL` | none | `https://www.boe.es/datosabiertos/api` | Kept for the optional BOE source, not used |
| `INGEST_CRON` | worker | `"0 3 * * *"` | Nightly load (Madrid time) |
| `INGEST_INITIAL_DAYS`, `INGEST_UPDATE_DAYS` | worker | `30`, `14` | Days loaded the first time and every night |
| `SUMMARY_LIMIT_PER_RUN` | worker | `50` | AI summaries written per load at most |
| `BDNS_CACHE_DIR`, `DEMO_DATA_FILE` | worker | set by `docker-compose.yml` | BDNS response cache and demo data file (to change them outside Docker) |

## AI summaries and the assistant (LLM)

The ingestion worker writes a short summary of each grant once and stores it in grants-db; it is never generated on a request. Only grants with an official extract or the text of their PDF get one. The assistant uses the same LLM. The LLM is chosen in `.env` with `LLM_PROVIDER`, so the project also runs on machines without an NVIDIA GPU:

| `LLM_PROVIDER` | Needs | Notes |
| --- | --- | --- |
| `ollama` | An NVIDIA GPU with Docker **or** Ollama installed on the host | Local model (`qwen3:8b` by default), free, nothing leaves the machine |
| `gemini` | `GEMINI_API_KEY` | Google Gemini API (`gemini-3.5-flash-lite` by default). Tested with a real call on 1 Dec 2026: a correct summary in 1.6 s |
| `anthropic` | `ANTHROPIC_API_KEY` | Claude API (`claude-haiku-5-5` by default) |
| `none` (**default**) | Nothing | No new summaries (the stored ones are still shown) and no assistant, which says so in its panel; everything else works the same. See [Without a GPU](#without-a-gpu-sin-gpu) |

To switch, change only `LLM_PROVIDER` and leave `LLM_MODEL` empty: each provider has its default model. `LLM_MODEL` overrides it; a name that clearly belongs to another provider (for example `qwen3:8b` left from Ollama when switching to `gemini`) is ignored, the log says so, and the default is used. If the LLM cannot be reached, the ingestion still finishes and the summaries are written in a later run. The user's personal data is never sent to the LLM; the assistant sends only the question and fragments of the official text.

### Without a GPU (Sin GPU)

Ollama needs an NVIDIA GPU to be fast. Without one there are two simple options; **the first is the recommended one to try the app**:

| | **A. `none` + demo data (recommended)** | B. `gemini` with your own key |
| --- | --- | --- |
| Needs | Nothing: no GPU, no account, no key | A free Gemini API key from Google AI Studio |
| AI summaries | The ones already in the demo data are shown (352 of 400 grants); no new ones are written | Shown, and the nightly loads write new ones with Gemini |
| Assistant "¿Cumplo los requisitos?" | Not available: the panel says so clearly ("El asistente no está activado en esta instalación…"), no error | Works |
| Everything else (search, filters, detail, login, saved grants, alerts, recommendations, REST, GraphQL) | Works the same | Works the same |

**A. `none` with the demo data.** `LLM_PROVIDER=none` is already the value in `.env.example`, so a copied `.env` needs no change. Start, then load the demo data with the three commands of [Demo data](#demo-data-start-in-minutes-without-the-bdns) (about 3 minutes):

```powershell
docker compose up -d --build
```

Do not start the `ollama` profile. `/api/health` says `degraded` until a real BDNS load finishes (the worker starts one on its own in the background): everything works meanwhile.

**B. Gemini with your own key.** Create a key at <https://aistudio.google.com/apikey> (Google account; the free tier has rate limits), and put it **only in `src/.env`**:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-key
```

`LLM_MODEL` can stay empty. Then `docker compose up -d` recreates the services with it (the default model is `gemini-3.5-flash-lite`). **Tested with a real key on 1 Dec 2026:** a correct summary of grant 944815 in 1.6 s (2,916 input tokens, 181 output tokens), which passed the amount and date check. To try your key once without saving anything: `docker compose exec -e LLM_PROVIDER=gemini -e GEMINI_API_KEY ingestion-worker python -m worker.summaries --dry-run --limit 1`, with the key in `$env:GEMINI_API_KEY`. To avoid spending the free quota on summaries, set `SUMMARY_LIMIT_PER_RUN=0`: the assistant still works. Note that the assistant then sends the user's question and fragments of the official text to Google; the user's profile and account data are never sent.

**No API key ever goes in the repository.** Keys live only in `src/.env`, which is in `.gitignore`; `.env.example` has the variables empty. Check before a commit that `git status` does not list `.env`.

### Ollama in Docker (NVIDIA GPU)

Needs Docker Desktop with WSL 2 (Windows) or the NVIDIA Container Toolkit (Linux). Set `LLM_PROVIDER=ollama` in `.env` (`LLM_MODEL` can stay empty: `qwen3:8b`). The `ollama` service only starts with its profile:

```powershell
docker compose --profile ollama up -d
```
```powershell
docker compose exec ollama ollama pull qwen3:8b
```

The model is downloaded only by that `ollama pull`, once: it is kept in the `ollama-models` volume, and nothing downloads it again when the stack starts. If the model is missing, the summaries are skipped and the worker log says which `ollama pull` to run.

`OLLAMA_URL=http://ollama:11434` (the default). Check that it uses the GPU: `docker compose exec ollama ollama ps` must say `100% GPU` after a summary.

If `ollama pull` fails because the network blocks Ollama's download servers, pull the same model from the official Qwen repository on Hugging Face and give it the usual name:

```powershell
docker compose exec ollama ollama pull hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M
```
```powershell
docker compose exec ollama ollama cp hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M qwen3:8b
```

**Keeping the model loaded (for the demo).** Loading `qwen3:8b` into the GPU takes about 10 s, so two things avoid that wait:

- `OLLAMA_KEEP_ALIVE` (in `.env`, `1h` by default) says how long Ollama keeps the model in the GPU after the last summary or question. The app sends it with every request, and the `ollama` container uses it as its default. Other values: `30m`, `-1` (never unload) or `0` (unload after each request, to free the GPU memory, about 6 GB, for something else).
- When search-service starts with `LLM_PROVIDER=ollama`, it warms the model up in the background: it loads it and asks for a one-token answer with the assistant's prompt, because on the GPU the first answer is slow even with the model loaded. It retries for about 2 minutes while Ollama starts. Its log says `LLM ollama:qwen3:8b loaded in N s`; searches work meanwhile. With `gemini` or `anthropic` there is nothing to load. Measured on an RTX 4060 Laptop: the first question after starting went from 19.6 s to 1.5 s.

So start the `ollama` profile **before or together with** the rest and check `docker compose exec ollama ollama ps`: `UNTIL` shows when the model will be unloaded. If Ollama was started more than 2 minutes after search-service, or the model was unloaded, the first question loads it again (about 10 s more); `docker compose restart search-service` loads it right away.

### Ollama installed on the host (no NVIDIA GPU, or macOS)

Install Ollama from <https://ollama.com> and get the model in a terminal:

```powershell
ollama pull qwen3:8b
```

or, if that network cannot reach Ollama's download servers, from the official Qwen repository on Hugging Face:

```powershell
ollama pull hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M
```
```powershell
ollama cp hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M qwen3:8b
```

Then set `LLM_PROVIDER=ollama` and `OLLAMA_URL=http://host.docker.internal:11434` in `.env` and do not start the `ollama` profile. Without a GPU it works, but each summary takes much longer; a smaller model (`ollama pull qwen3:4b` and `LLM_MODEL=qwen3:4b`) is faster.

### Generating summaries by hand

```powershell
docker compose exec ingestion-worker python -m worker.summaries --dry-run --limit 3
```
```powershell
docker compose exec ingestion-worker python -m worker.summaries --limit 200
```

The first one prints three summaries and saves nothing; the second writes up to 200 now. How the summaries are checked: [docs/architecture.md](../docs/architecture.md). Nine example questions to the assistant and how the answers were checked: [docs/assistant-eval.md](../docs/assistant-eval.md).

## Dependencies per service

With Docker there is nothing to install: each image installs its own dependencies. For the tests or for running without Docker, install them once per service (Node.js 24 and Python 3.12+):

| Service | Language | Install (from `src/`) |
| --- | --- | --- |
| `client` | TypeScript (Vite) | `cd client; npm install; cd ..` |
| `gateway` | Node.js (Fastify) | `cd gateway; npm install; cd ..` |
| `users-service` | Node.js (Fastify) | `cd users-service; npm install; cd ..` |
| `search-service` | Python (FastAPI) | virtual environment + `pip install -r requirements.txt` (below) |
| `ingestion-worker` | Python | the same, in its own folder |
| `common/` | Python | nothing: a shared package that both Python services import (`PYTHONPATH`) |

`npm ci` instead of `npm install` installs exactly the versions of `package-lock.json`. For each Python service, install the CPU build of PyTorch first (the default one includes CUDA and is about 2.5 GB larger), then its requirements; `requirements-dev.txt` adds pytest and Ruff for the tests:

```powershell
cd search-service; py -3.12 -m venv .venv; .venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu; .venv\Scripts\python -m pip install -r requirements.txt; cd ..
```
```powershell
cd ingestion-worker; py -3.12 -m venv .venv; .venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu; .venv\Scripts\python -m pip install -r requirements.txt; cd ..
```

(Replace `requirements.txt` with `requirements-dev.txt` to run the tests. If the folder of a virtual environment is moved, its `.exe` launchers such as `pip.exe` stop working; `python -m pip` keeps working.)

## Running without Docker

Docker is the supported way, but every service also runs directly on the computer. Tested on Windows with Node.js 24 and Python 3.13, loading the demo data. Install the [dependencies](#dependencies-per-service) first.

**1. Data stores.** PostgreSQL 16 with two databases, and Qdrant:

- PostgreSQL: create the user `grantlens` (password `grantlens`) and the databases `users` and `grants` owned by it (`CREATE ROLE grantlens LOGIN PASSWORD 'grantlens'; CREATE DATABASE users OWNER grantlens; CREATE DATABASE grants OWNER grantlens;`). The services create their tables on start (migrations).
- Qdrant: download the release for your system from <https://github.com/qdrant/qdrant/releases> and run it; it listens on port 6333.

If Docker is available but you want the services outside it, you can also start only the data stores, on ports of their own (they are separate from the Compose stack and its volumes; `--rm` deletes them when stopped):

```powershell
docker run -d --rm --name gl-users-db -p 5432:5432 -e POSTGRES_USER=grantlens -e POSTGRES_PASSWORD=grantlens -e POSTGRES_DB=users postgres:16-alpine
```
```powershell
docker run -d --rm --name gl-grants-db -p 5433:5432 -e POSTGRES_USER=grantlens -e POSTGRES_PASSWORD=grantlens -e POSTGRES_DB=grants postgres:16-alpine
```
```powershell
docker run -d --rm --name gl-qdrant -p 6333:6333 qdrant/qdrant:v1.20.0
```

The commands below use those ports (users-db on 5432, grants-db on 5433); with one native PostgreSQL, both URLs use 5432. Without Docker the services do not read `.env`: each terminal sets its own variables. Use the same `JWT_SECRET` in the gateway and users-service.

**2. search-service** (terminal 1, from `src/`). The first start downloads the embedding model (1.1 GB) from Hugging Face:

```powershell
cd search-service; $env:PYTHONPATH = ".;.."; $env:GRANTS_DB_URL = "postgresql://grantlens:grantlens@localhost:5433/grants"; $env:QDRANT_URL = "http://localhost:6333"; $env:LLM_PROVIDER = "none"; .venv\Scripts\python -m uvicorn app.main:app --port 8000
```

**3. Data** (terminal 2): load the demo data (about 3 minutes on a CPU) or run a real load from the BDNS (`-m worker.main --once --days 7`, about an hour; `-m worker.main` alone keeps running and loads every night):

```powershell
cd ingestion-worker; $env:PYTHONPATH = ".;.."; $env:GRANTS_DB_URL = "postgresql://grantlens:grantlens@localhost:5433/grants"; $env:QDRANT_URL = "http://localhost:6333"; $env:LLM_PROVIDER = "none"; $env:DEMO_DATA_FILE = "..\demo\grants.json.gz"; .venv\Scripts\python -m worker.demo_data --load
```

**4. users-service** (terminal 3):

```powershell
cd users-service; $env:USERS_DB_URL = "postgres://grantlens:grantlens@localhost:5432/users"; $env:JWT_SECRET = "pon-aqui-un-secreto-largo"; $env:SEARCH_SERVICE_URL = "http://localhost:8000"; npm start
```

**5. Client and gateway** (terminal 4): build the client once, and the gateway serves it with the API:

```powershell
cd client; npm run build; cd ..
```
```powershell
cd gateway; $env:JWT_SECRET = "pon-aqui-un-secreto-largo"; $env:USERS_SERVICE_URL = "http://localhost:3001"; $env:SEARCH_SERVICE_URL = "http://localhost:8000"; $env:CLIENT_DIR = "..\client\dist"; npm start
```

Open <http://localhost:8080>; the API docs and GraphiQL are at the same addresses as with Docker. With the demo data, `/api/health` says `degraded` (no real BDNS load yet) while everything works. Instead of building the client, `npm run dev` in `client/` serves it on <http://localhost:5173> with hot reload. Ctrl+C stops each service.

## Client development with hot reload

Keep the backend running with Docker and start the Vite dev server:

```powershell
docker compose up -d
```
```powershell
cd client; npm install; npm run dev
```

Open <http://localhost:5173>. Vite reloads the page on every change and forwards `/api/*` to the gateway on `http://localhost:8080` (set `GATEWAY_URL` to use another one). The demo build is the one the gateway serves on port 8080; after changing the client, run `docker compose up -d --build gateway` to update it.

## Tests

602 automated tests (client 146, gateway 51, users-service 79, search-service 138, ingestion-worker 188). The Node tests use `fastify.inject()` (no server, no network) and the Python tests use FastAPI's `TestClient`, an in-memory Qdrant and real BDNS responses saved as fixtures. None needs Docker running.

| Part | Framework | Command (from `src/`) |
| --- | --- | --- |
| Web client (includes the axe-core accessibility audit of every view) | Vitest + jsdom | `cd client; npm ci; npm test; npm run typecheck` |
| Gateway | Vitest | `cd gateway; npm ci; npm test` |
| users-service | Vitest | `cd users-service; npm ci; npm test` |
| search-service | pytest | `cd search-service; .venv\Scripts\python -m pytest` |
| ingestion-worker (also tests `common/`, the LLM adapter included) | pytest | `cd ingestion-worker; .venv\Scripts\python -m pytest` |

Each Python service needs its virtual environment once, with `requirements-dev.txt` (see [Dependencies per service](#dependencies-per-service)). Lint and format of the Python code (configuration in `ruff.toml`):

```powershell
search-service\.venv\Scripts\python -m ruff check .; search-service\.venv\Scripts\python -m ruff format --check .
```

Quality checks that are not unit tests:

- **Search:** 10 test queries checked by hand (P@5 75 %, Hit@5 8 of 8 among the queries with data) and the calibration of the minimum scores: [docs/search-eval.md](../docs/search-eval.md).
- **Assistant:** 9 questions on 3 real grants: [docs/assistant-eval.md](../docs/assistant-eval.md).
- **Accessibility:** axe-core in the tests and in Chrome, plus a manual review: [docs/frontend-review.md](../docs/frontend-review.md).

## Data sources

- **BDNS, Base de Datos Nacional de Subvenciones** ([infosubvenciones.es](https://www.infosubvenciones.es/bdnstrans/GE/es/index)), through its public REST API, without a key. GrantLens loads only competitive calls (*concurrencia competitiva*); direct grants to a named entity are left out. It stores the original BDNS response of every call, makes at most one request per second and caches the responses, because the API warns that access can be restricted in case of abuse. The texts are those of the official calls; each grant links to its official page.
- **PDF documents of the calls**, from the BDNS, for the calls without an official extract (text only, no OCR).
- **Embedding model:** [`sentence-transformers/paraphrase-multilingual-mpnet-base-v2`](https://huggingface.co/sentence-transformers/paraphrase-multilingual-mpnet-base-v2) (Hugging Face).
- **LLM:** Qwen3 8B through Ollama ([`Qwen/Qwen3-8B-GGUF`](https://huggingface.co/Qwen/Qwen3-8B-GGUF)), or Gemini or Claude through their APIs.

The BOE open-data API was considered as a second source (optional task 3.4) but is not used: the BDNS already includes the text of the official extract.

## Known limitations

- **It only knows what the BDNS publishes.** The first load covers the calls registered in the last 30 days, and each nightly load adds the new ones; older calls are not loaded.
- **Many deadlines are only text.** About half of the calls give the deadline as text ("10 días hábiles desde la publicación…"), so they show "Plazo sin fecha" and are never hidden as closed. The maximum amount per applicant is not in the BDNS data (only in the PDF), so the app shows the total budget.
- **Search quality** (details in [docs/search-eval.md](../docs/search-eval.md)): short or first-person queries ("quiero montar mi negocio") score lower than descriptive ones; the search does not tell a tenant from a landlord; and some off-topic queries still get results, because they score as high as short real queries. Local calls whose region cannot be worked out have no region and only appear without a region filter.
- **AI summaries** exist only for calls with an official extract or PDF text (96 % of them). They can be wrong: amounts and dates are checked against the text, and a summary that fails the check is not shown, but the rest of the wording is not. The assistant answers from at most 6 fragments and can miss information that is elsewhere in the text.
- **Alerts** notify only inside the app (no email), and every 15 minutes at most.
- **Recommendations** ("Convocatorias para ti") come from 13 fixed interests with hand-written searches, so they are only as good as those searches and the calls loaded: some profiles get fewer than 5, or none ("Ahora no hay convocatorias claras para tu perfil"). A grant has one region, so a State call for several communities (for example Ceuta and Melilla) has none: it appears in searches without a region filter, but is never recommended.
- **A prototype, not a production service:** no HTTPS (it runs on `localhost`), the JWT is kept in `localStorage`, the rate limit is per IP (with Docker Desktop, in practice per computer), and the Node services' tests use an in-memory fake of PostgreSQL.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| **You are about to run `docker compose down -v`** | Don't. It deletes both databases, the vectors, the AI summaries and the models. Use `docker compose stop` or `docker compose down` (without `-v`). |
| `/api/health` says a service is `unreachable`, or the app says "El servicio no está disponible" | It may still be starting (search-service loads its model first, about 30 s). Check `docker compose ps` and `docker compose logs <service>`. Start the whole stack, not one service on its own: `docker compose restart search-service` with the rest stopped makes it restart in a loop, because it cannot find grants-db. |
| The search returns nothing | The first data load has not reached its embedding step yet (see [What happens the first time](#what-happens-the-first-time)), or load the [demo data](#demo-data-start-in-minutes-without-the-bdns). |
| The BDNS does not answer (before a demo) | Load the [demo data](#demo-data-start-in-minutes-without-the-bdns): everything works without it. |
| `worker.demo_data --load` says `An ingestion run is in progress` | The worker is loading from the BDNS (on a fresh install, its first load, 2–3 hours). Stop it, load with `docker compose run --rm`, and start it again: the three commands in [Demo data](#demo-data-start-in-minutes-without-the-bdns). |
| `/api/health` says `degraded` right after loading the demo data | Normal: there has been no real BDNS load yet, and everything works. See the note in [Demo data](#demo-data-start-in-minutes-without-the-bdns). |
| `last_ingest_ok_at` is old or `null` | The worker starts a catch-up load on its own within 15 minutes, or within an hour if the last load failed (for example, the BDNS was down). To start one now: `docker compose exec ingestion-worker python -m worker.main --once`. While the computer sleeps, Docker's virtual machine sleeps too and the 3:00 load waits. |
| Port 8080 is in use | Set `GATEWAY_PORT` in `.env` to another port. |
| The gateway or users-service exits at start | `JWT_SECRET` is missing in `.env`. |
| The assistant says "no está activado en esta instalación" | `LLM_PROVIDER` is `none` (or `gemini`/`anthropic` without its key). That is expected without an LLM: see [Without a GPU](#without-a-gpu-sin-gpu). |
| No AI summaries, or the assistant says "no está disponible ahora mismo" | The LLM is configured but does not answer. Check `LLM_PROVIDER` in `.env`. With `ollama`: is the profile running (`docker compose --profile ollama up -d`)? Is the model there (`docker compose exec ollama ollama list`)? |
| The first question to the assistant takes 10 to 20 s | The model was not loaded yet: `docker compose restart search-service` loads it, and `OLLAMA_KEEP_ALIVE` keeps it loaded. |
| `ollama ps` shows part of the model on the CPU | Another program is using the GPU memory, or the model is not `qwen3:8b` with an 8K context. Close it and restart the `ollama` service. |
| Docker uses a lot of disk | The build cache grows with every `--build`: `docker builder prune` frees it without touching the data. |
| A script piped into a container with `Get-Content` gets its accents mangled (Windows PowerShell 5.1) | Run `$OutputEncoding = [System.Text.UTF8Encoding]::new($false)` first, and use `Get-Content -Raw -Encoding UTF8` (see [docs/search-eval.md](../docs/search-eval.md)). |
| Shell scripts or SQL fail inside Docker after cloning on Windows | `.gitattributes` keeps them with LF line endings. If they were converted, clone again with `git config --global core.autocrlf input`. |

## Documentation

| Document | Contents |
| --- | --- |
| [PLAN.md](../PLAN.md) | Requirements, architecture rules, data model, API, calendar and the log of every task |
| [docs/architecture.md](../docs/architecture.md) | The BDNS API as verified, how each field maps to the database, decisions, and the LLM choice |
| [docs/search-eval.md](../docs/search-eval.md) | Search evaluation (10 queries) and the calibration of the minimum scores of the search and the alerts |
| [docs/assistant-eval.md](../docs/assistant-eval.md) | Assistant evaluation (9 questions, 3 prompt versions) |
| [docs/frontend-review.md](../docs/frontend-review.md) | Review of the client against Modern Web Guidance, and the axe-core audit |
| [docs/graphql.md](../docs/graphql.md) | The read-only GraphQL API: schema, examples, and the check that it gives the same results as REST |
| [docs/final-figures.md](../docs/final-figures.md) | Final figures for the presentation: data, tests, evaluations and measured times |
| [docs/demo-checklist.md](../docs/demo-checklist.md) | Checklist for the demo |
| [presentation/](../presentation/) | The final presentation |
| <http://localhost:8080/api/docs> | The API (OpenAPI 3, Swagger UI), with the routes of both services; `/api/openapi.json` for the spec |

## Credits

Developed by Mikel Oyarzabal for DASW (Universidad de Deusto). Built with the assistance of **Claude Code** (Anthropic): the author made the design decisions, reviewed and tested every task, and made every commit; Claude Code wrote most of the code and documentation under that direction, following [PLAN.md](../PLAN.md).

Grant data from the Base de Datos Nacional de Subvenciones. The AI summaries and answers are orientation, not legal advice.
