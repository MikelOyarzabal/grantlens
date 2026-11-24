# GrantLens

Discover Spanish public grants, scholarships and subsidies by describing your situation in natural language.

Individual project for DASW (Universidad de Deusto). Work in progress: see [PLAN.md](PLAN.md) for the architecture and task list.

## Running it

There are two ways to run the web client. Both use the same gateway, so the browser only ever talks to the gateway's API (`/api/...`).

### 1. Everything with Docker (demo)

```bash
cp .env.example .env
docker compose up --build
```

Open <http://localhost:8080>. The gateway serves the web client and the API on the same port:

| URL | What it is |
| --- | --- |
| <http://localhost:8080> | Web client (SPA) |
| <http://localhost:8080/api/docs> | API documentation (Swagger UI) |
| <http://localhost:8080/api/health> | Status of every service |

The gateway image builds the client itself (`gateway/Dockerfile`, first stage: `npm ci` and `npm run build` in `client/`), so nothing has to be built by hand. After changing the client, run `docker compose up --build` again.

### 2. Client development with hot reload

Keep the backend running with Docker and start the Vite dev server:

```bash
docker compose up -d
cd client
npm install
npm run dev
```

Open <http://localhost:5173>. Vite reloads the page on every change and forwards `/api/*` to the gateway on `http://localhost:8080` (set `GATEWAY_URL` to use another one).

Client tests: `npm test` (Vitest) and `npm run typecheck` in `client/`.

## AI summaries (LLM)

The ingestion worker writes a short summary of each grant (what it is, for whom, how much, deadline, key requirements) once, and stores it in grants-db. Only grants with an official extract or the text of their PDF get one; at most `SUMMARY_LIMIT_PER_RUN` per ingestion run (50 by default). The LLM is chosen in `.env` with `LLM_PROVIDER`, so the project also runs on machines without an NVIDIA GPU:

| `LLM_PROVIDER` | Needs | Notes |
| --- | --- | --- |
| `ollama` | An NVIDIA GPU with Docker **or** Ollama installed on the host | Local model (`qwen3:8b` by default), free, nothing leaves the machine |
| `gemini` | `GEMINI_API_KEY` | Google Gemini API (`gemini-3.5-flash-lite` by default) |
| `anthropic` | `ANTHROPIC_API_KEY` | Claude API (`claude-haiku-5-5` by default) |
| `none` | Nothing | No summaries; everything else works the same |

`LLM_MODEL` overrides the default model. If the LLM cannot be reached, the ingestion still finishes and the summaries are written in a later run.

### Ollama in Docker (NVIDIA GPU)

Needs Docker Desktop with WSL 2 (Windows) or the NVIDIA Container Toolkit (Linux). The `ollama` service only starts with its profile:

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull qwen3:8b
```

The model is downloaded only by that `ollama pull`, once: it is kept in the `ollama-models` volume, and nothing downloads it again when the stack starts. If the model is missing, the summaries are skipped and the worker log says which `ollama pull` to run.

`OLLAMA_URL=http://ollama:11434` (the default). Check that it uses the GPU: `docker compose exec ollama ollama ps` must say `100% GPU` after a summary.

**Keeping the model loaded (for the demo).** Loading `qwen3:8b` into the GPU takes about 10 s, so two things avoid that wait:

- `OLLAMA_KEEP_ALIVE` (in `.env`, `1h` by default) says how long Ollama keeps the model in the GPU after the last summary or question. The app sends it with every request, and the `ollama` container uses it as its default. Other values: `30m`, `-1` (never unload) or `0` (unload after each request, to free the GPU memory, about 6 GB, for something else).
- When search-service starts with `LLM_PROVIDER=ollama`, it warms the model up in the background: it loads it and asks for a one-token answer with the assistant's prompt, because on the GPU the first answer is slow even with the model loaded. It retries for about 2 minutes while Ollama starts. Its log says `LLM ollama:qwen3:8b loaded in N s`; searches work meanwhile. With `gemini` or `anthropic` there is nothing to load. Measured on an RTX 4060 Laptop: the first question after starting went from 19.6 s to 1.5 s.

So start the `ollama` profile **before or together with** the rest (`docker compose --profile ollama up -d`) and check `docker compose exec ollama ollama ps`: `UNTIL` shows when the model will be unloaded. If Ollama was started more than 2 minutes after search-service, or the model was unloaded, the first question loads it again (about 10 s more); `docker compose restart search-service` loads it right away.

If `ollama pull` fails because the network blocks Ollama's download servers, pull the same model from the official Qwen repository on Hugging Face and give it the usual name:

```bash
docker compose exec ollama ollama pull hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M
docker compose exec ollama ollama cp hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M qwen3:8b
```

### Ollama installed on the host (no NVIDIA GPU, or macOS)

Install Ollama from <https://ollama.com> and get the model in a terminal:

```bash
ollama pull qwen3:8b
```

or, if that network cannot reach Ollama's download servers, from the official Qwen repository on Hugging Face:

```bash
ollama pull hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M
ollama cp hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M qwen3:8b
```

Then set `OLLAMA_URL=http://host.docker.internal:11434` in `.env` and do not start the `ollama` profile. Without a GPU it works, but each summary takes much longer; a smaller model (`ollama pull qwen3:4b` and `LLM_MODEL=qwen3:4b`) is faster.

### Assistant "¿Cumplo los requisitos?"

The grant detail page has an assistant (for logged-in users) that answers questions about the
grant from the most relevant fragments of its official text, and shows those fragments. It uses
the same `LLM_PROVIDER`; with `ollama`, start the `ollama` profile first. Nine example questions
and how the answers were checked: [docs/assistant-eval.md](docs/assistant-eval.md).

### Generating summaries by hand

```bash
docker compose exec ingestion-worker python -m worker.summaries --dry-run --limit 3   # print, save nothing
docker compose exec ingestion-worker python -m worker.summaries --limit 200           # generate and save now
```
