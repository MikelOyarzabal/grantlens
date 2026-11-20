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
