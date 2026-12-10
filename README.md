# GrantLens

Discover Spanish public grants, scholarships and subsidies (*ayudas, becas y subvenciones*) by describing your situation in natural language. Semantic search over the national grants database (BDNS), plain-language AI summaries and an assistant that answers questions about each call.

Individual project for DASW, Universidad de Deusto (2026). Microservices: an API gateway and a users service in Node.js (Fastify), a search service in Python (FastAPI) and an ingestion worker in Python, with PostgreSQL, Qdrant and a web client in HTML5 + TypeScript.

| Folder | Contents |
| --- | --- |
| [src/](src/) | All the source code. **How to install, run and test it: [src/README.md](src/README.md)** |
| [presentation/](presentation/) | The final presentation |
| [docs/](docs/) | Architecture, evaluations (search, assistant, accessibility), GraphQL, demo checklist and [final figures](docs/final-figures.md) |
| [PLAN.md](PLAN.md) | Project plan, decisions and the log of every task |

Quick start, with Docker (details, requirements and the options without a GPU or without Docker in [src/README.md](src/README.md)):

```powershell
cd src; Copy-Item .env.example .env; docker compose up -d --build
```

A fresh install has no grants yet: the worker's first load from the BDNS takes 2–3 hours. To try it in minutes, load the demo data (400 grants with their AI summaries, about 3 minutes; why the worker is stopped meanwhile: [src/README.md](src/README.md#demo-data-start-in-minutes-without-the-bdns)):

```powershell
docker compose stop ingestion-worker; docker compose run --rm ingestion-worker python -m worker.demo_data --load; docker compose start ingestion-worker
```

Then open <http://localhost:8080> (client), <http://localhost:8080/api/docs> (REST API) and <http://localhost:8080/graphiql/> (GraphQL).

> The AI summaries and answers are orientation, not legal advice. Grant data from the Base de Datos Nacional de Subvenciones.
