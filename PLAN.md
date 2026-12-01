# GrantLens: plan de proyecto para Claude Code

> **Cómo usar este archivo.** Guárdalo en la raíz del repositorio como `PLAN.md` (o como `CLAUDE.md` si quieres que Claude Code lo lea automáticamente en cada sesión). Después pídele a Claude Code:
> *"Lee PLAN.md y haz la tarea 0.1. Cuando acabes cada tarea, apúntala en la sección Progreso."*
>
> Trabaja **una fase cada vez** y revisa el resultado antes de pasar a la siguiente.

---

## 1. Contexto

**GrantLens** es una aplicación web para descubrir ayudas, becas y subvenciones públicas españolas. El usuario describe su situación en lenguaje natural ("soy estudiante de máster en Bilbao y quiero irme de Erasmus") y recibe las convocatorias más relevantes. Cada una viene con un resumen en lenguaje claro generado por un LLM.

- **Contexto académico:** proyecto individual de la asignatura DASW (Universidad de Deusto). Profesor: Diego (dipina@deusto.es).
- **Entrega final:** **15 de diciembre de 2026** (confirmar si es martes 15 o miércoles 16; ver sección 9). Es un prototipo funcional, no un producto en producción.
- **Diseño ya aprobado** en la primera entrega (presentación `GrantLens_First_Submission_v2.pptx`). **No cambies la arquitectura sin preguntarme antes.**

### Requisitos obligatorios de la asignatura (no negociables)

- [ ] Arquitectura de microservicios.
- [ ] Al menos un servicio backend en **Python con FastAPI**.
- [ ] Al menos un servicio backend en **Node.js**.
- [ ] Comunicación entre componentes mediante **APIs REST**.
- [ ] Un **API Gateway** que orquesta los servicios y es el único punto de entrada.
- [ ] Cliente web en **HTML5 + TypeScript moderno** (ES modules, `fetch`, `async/await`).
- [ ] Al menos un **almacén de datos persistente**.
- [ ] APIs REST documentadas con **OpenAPI 3.x**.
- [ ] Recomendado: datos externos (open data / Web APIs) y un **LLM de terceros**.

---

## 2. Arquitectura

```
                        ┌──────────────────────────┐
  Navegador (SPA) ────► │  API Gateway (Node.js)   │  :8080  ← ÚNICO punto de entrada público
  HTML5 + TypeScript    │  routing · JWT · rate    │
                        └──────┬────────────┬──────┘
                               │ REST/JSON  │ REST/JSON
               ┌───────────────▼──┐     ┌───▼──────────────────────┐
               │ users-service    │◄───►│ search-service           │
               │ Node.js/Fastify  │REST │ Python/FastAPI           │
               │ :3001            │     │ :8000                    │
               └────────┬─────────┘     └───┬──────────┬───────┬───┘
                        │                   │          │       │ HTTPS
                ┌───────▼──────┐   ┌────────▼───┐ ┌────▼────┐  ▼
                │ users-db     │   │ grants-db  │ │ Qdrant  │  LLM API
                │ PostgreSQL   │   │ PostgreSQL │ │ :6333   │  (Gemini Flash /
                └──────────────┘   └────────▲───┘ └────▲────┘   Claude Haiku)
                                            │          │
                                   ┌────────┴──────────┴───┐
   BDNS API (JSON) ──────────────► │ ingestion-worker      │
   BOE API  (JSON) ──────────────► │ Python, programado    │
                                   └───────────────────────┘
```

### Reglas de arquitectura

1. **El cliente solo habla con el gateway.** Nunca llama directamente a un servicio.
2. **Cada servicio es dueño de su base de datos.** `users-service` → `users-db`; `search-service` e `ingestion-worker` → `grants-db` + Qdrant. Ningún servicio lee la base de datos de otro.
3. **El JWT lo emite `users-service`** en el login, y lo valida **el gateway** en cada ruta protegida. El gateway reenvía el `user_id` a los servicios en la cabecera `X-User-Id`.
4. **Los servicios internos no se exponen** fuera de la red de Docker. Solo el gateway publica un puerto.
5. **El LLM se usa a través de un adaptador** (`llm/provider.py`). El proveedor y el modelo se eligen con variables de entorno.
6. **Los resúmenes del LLM se generan una sola vez por convocatoria** y se guardan en `grants-db`. Nunca se generan en cada petición.

---

## 3. Stack técnico

| Componente | Tecnología | Notas |
| --- | --- | --- |
| Cliente | HTML5, TypeScript, Vite | SPA sin framework pesado (o Vite + Lit/vanilla). Router en el cliente con `history API` |
| Gateway | Node.js (LTS), **Fastify**, `@fastify/http-proxy`, `@fastify/jwt`, `@fastify/rate-limit`, `@fastify/swagger` + `@fastify/swagger-ui` | ES modules (`"type": "module"`). **Fastify por indicación del profesor (4 nov); no usar Express** |
| users-service | Node.js (LTS), **Fastify**, `pg`, `bcrypt`, `@fastify/swagger` | ES modules. Validación con el JSON Schema de cada ruta (nativo en Fastify); la misma schema genera el OpenAPI |
| search-service | Python 3.12, FastAPI, Pydantic v2, `psycopg` (v3), `qdrant-client`, `sentence-transformers` | OpenAPI automático en `/docs` |
| ingestion-worker | Python 3.12, `httpx`, `APScheduler` | Comparte el paquete `common/` con search-service |
| Bases de datos | PostgreSQL 16 (×2), Qdrant | Una instancia de Postgres por servicio |
| Embeddings | `sentence-transformers`, modelo multilingüe | Por defecto `paraphrase-multilingual-mpnet-base-v2` (768 dim). Configurable por `EMBEDDING_MODEL` |
| LLM | Gemini Flash o Claude Haiku | Antes de programar, **comprueba los nombres de modelo actuales** en la documentación del proveedor; no los inventes |
| Orquestación | Docker Compose | `docker compose up` debe levantar todo |
| Tests | Vitest + `fastify.inject()` (Node), pytest (Python) | `inject()` prueba las rutas sin levantar el servidor |

**No usar:** MongoDB, Elasticsearch, GraphQL (solo si da tiempo, como opcional), frameworks pesados de frontend si no aportan.

---

## 4. Estructura del repositorio

**Reestructurado el 1 dic** para la entrega final: todo el código en `src/` (autocontenido: `cd src` y `docker compose up`), la presentación en `presentation/` y la documentación en `docs/`. Las filas de Progreso anteriores al 1 dic usan las rutas de entonces (sin `src/`).

```
grantlens/
├── README.md                   ← corto: enlaza a src/README.md, presentation/ y docs/
├── PLAN.md                     ← este archivo
├── CLAUDE.md, .claude/        ← solo en local (en .gitignore desde el 1 dic): configuración de Claude Code
├── presentation/               ← presentación final (.pptx o .pdf)
├── docs/                       ← architecture, search-eval, assistant-eval, frontend-review, graphql,
│                                 demo-checklist, final-figures, screenshots/
└── src/
    ├── README.md               ← cómo instalar, arrancar y probar (con Docker y sin Docker)
    ├── docker-compose.yml, .env.example, .dockerignore, ruff.toml
    ├── gateway/                ← Node.js (Fastify); su imagen compila y sirve client/
    │   ├── src/{index.js, app.js, auth.js, routes.js, openapi.js, spa.js, ...}
    │   └── tests/
    ├── users-service/          ← Node.js (Fastify)
    │   ├── src/{index.js, db.js, routes/, schemas/, alerts-job.js}
    │   ├── migrations/
    │   └── tests/
    ├── search-service/         ← Python / FastAPI
    │   ├── app/{main.py, routes/, models.py, db.py, search.py, graphql_api.py, recommend.py, ...}
    │   ├── scripts/{search_eval.py, compare_graphql.py}
    │   └── tests/
    ├── ingestion-worker/       ← Python
    │   ├── worker/{main.py, bdns.py, normalize.py, regions.py, pdf_text.py, chunk_embed.py, summaries.py, demo_data.py, ...}
    │   └── tests/
    ├── common/                 ← paquete Python compartido (modelos, embeddings, migraciones, intereses, llm/)
    ├── grants-db/migrations/
    ├── client/                 ← SPA (Vite + TypeScript)
    └── demo/grants.json.gz     ← datos de demo (tarea 4.4)
```

---

## 5. Modelo de datos

### users-db (PostgreSQL, propiedad de users-service)

```sql
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE profiles (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  region           TEXT,              -- p. ej. 'País Vasco'
  beneficiary_type TEXT,              -- 'persona_fisica' | 'asociacion' | 'pyme_autonomo' | 'gran_empresa' (los de la BDNS, ver docs/architecture.md)
  age_range        TEXT,
  interests        TEXT[] DEFAULT '{}',
  language         TEXT DEFAULT 'es'
);

CREATE TABLE saved_grants (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_id       TEXT NOT NULL,       -- bdns_code; referencia a otro servicio, SIN foreign key
  title_snapshot TEXT NOT NULL,       -- copia para que la lista funcione aunque el grant desaparezca
  deadline_snapshot DATE,
  status         TEXT NOT NULL DEFAULT 'interested'
                 CHECK (status IN ('interested','applying','applied','discarded')),
  notes          TEXT,
  saved_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, grant_id)
);

CREATE TABLE alerts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query_text   TEXT NOT NULL,
  filters      JSONB NOT NULL DEFAULT '{}',
  frequency    TEXT NOT NULL DEFAULT 'weekly' CHECK (frequency IN ('daily','weekly')),
  last_sent_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,        -- 002: inicio de su última comprobación (tarea 3.3)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 002 (tarea 3.3): convocatorias nuevas encontradas por cada alerta
CREATE TABLE alert_matches (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id          UUID NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  grant_id          TEXT NOT NULL,    -- bdns_code, sin foreign key (otro servicio)
  title_snapshot    TEXT NOT NULL,
  deadline_snapshot DATE,
  score             REAL,
  matched_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_at           TIMESTAMPTZ,      -- NULL hasta que se marca como vista
  UNIQUE (alert_id, grant_id)
);
```

### grants-db (PostgreSQL, propiedad de search-service / ingestion-worker)

```sql
CREATE TABLE grants (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bdns_code          TEXT UNIQUE NOT NULL,
  title              TEXT NOT NULL,
  issuing_body       TEXT,
  region             TEXT,            -- una comunidad autónoma, 'España' (solo el Estado) o NULL (ver sección 7)
  beneficiary_types  TEXT[] DEFAULT '{}',
  budget_eur         NUMERIC,         -- la interfaz muestra este importe
  max_amount_eur     NUMERIC,         -- siempre NULL: la BDNS no lo da (solo está en el PDF)
  open_date          DATE,
  deadline           DATE,            -- NULL si la BDNS solo da el plazo en texto
  deadline_text      TEXT,            -- 002: plazo en texto de la BDNS (textFin)
  status             TEXT NOT NULL DEFAULT 'unknown'   -- 002 (+ 'cancelled' en 004)
                     CHECK (status IN ('open','closed','unknown','cancelled')),
  source_url         TEXT,
  boe_id             TEXT,            -- p. ej. 'BOE-B-2026-12345' si se ha enriquecido con el BOE
  full_text          TEXT,            -- extracto oficial (anuncios[].texto) sin HTML
  pdf_text           TEXT,            -- 006: texto del PDF de la convocatoria (pypdf, sin OCR), solo si no hay extracto
  pdf_checked_at     TIMESTAMPTZ,     -- 006: cuándo se miraron sus PDF (aunque no tuvieran texto)
  text_source        TEXT             -- 003: texto embebido en Qdrant
                     CHECK (text_source IN ('extract','fields','pdf')),
  text_hash          TEXT,            -- 003: SHA-256 de (modelo de embeddings + texto embebido)
  raw                JSONB,           -- respuesta original de la BDNS (por eso no hace falta MongoDB)
  ai_summary         TEXT,
  ai_summary_model   TEXT,
  ai_summary_at      TIMESTAMPTZ,
  ai_summary_status  TEXT             -- 007: 'ok' o 'needs_review' (importes o fechas que no están en el texto)
                     CHECK (ai_summary_status IN ('ok','needs_review')),
  ai_summary_review  TEXT,            -- 007: resumen rechazado y motivo, para revisarlo a mano
  first_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),  -- 008: primera carga (las anteriores: fechaRecepcion de la BDNS)
  indexed_at         TIMESTAMPTZ,      -- 008: último cambio del texto indexado en Qdrant (chunk_embed.py)
  variant_key        TEXT GENERATED ALWAYS AS (…) STORED,  -- 009: grupo de convocatorias casi idénticas (tarea 4.6)
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON grants (deadline);
CREATE INDEX ON grants (region);
CREATE INDEX ON grants (status);     -- 002

-- 005: una fila por carga (programada, de recuperación o --once)
CREATE TABLE ingest_runs (
  id             BIGSERIAL PRIMARY KEY,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ,
  status         TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed')),
  grants_new     INTEGER,             -- convocatorias insertadas
  grants_updated INTEGER,             -- convocatorias que ya existían y se actualizaron
  error          TEXT                 -- motivo del fallo ('interrupted' si se cortó a mitad)
);
```

- Las columnas marcadas con `002` las añade la migración `grants-db/migrations/002_deadline_status.sql`, y las marcadas con `003`, `003_text_source.sql`. La `004_cancelled_status.sql` añade el valor `cancelled` a `status`, la `005_ingest_runs.sql`, la tabla `ingest_runs`, la `006_pdf_text.sql`, `pdf_text` y `pdf_checked_at`, la `007_ai_summary_review.sql`, `ai_summary_status` y `ai_summary_review`, la `008_alert_times.sql`, `first_seen_at` e `indexed_at` (para saber qué es nuevo para una alerta: `updated_at` cambia en cada carga nocturna), y la `009_variant_key.sql`, `variant_key`: una columna generada por PostgreSQL que agrupa las convocatorias casi idénticas (mismo órgano, mismo texto oficial de al menos 200 caracteres y mismos 80 primeros caracteres del título normalizado; tarea 4.6). La `010_variant_key_extracto.sql` (29 nov) la vuelve a crear quitando del título normalizado un «Extracto», «Extracto de la/del/de los/de las/de» inicial, para que «Extracto de la Orden…» y «Orden…» caigan en el mismo grupo.
- `text_source` dice qué texto se embebió: `extract` (el extracto oficial), `pdf` (el texto del PDF de la convocatoria, cuando no hay extracto; tarea 1.9) o `fields` (título + campos estructurados, cuando no hay ninguno de los dos). Si el extracto llega después, gana al PDF y se reindexa. Lo escribe `chunk_embed.py` junto con `text_hash`. **La tarea 3.1 solo generará resumen IA cuando `text_source` sea `extract` o `pdf`**: con solo los campos estructurados no hay texto suficiente para un resumen fiable.
- `status` se calcula a partir de `deadline`: `open` si `deadline >= hoy`, `closed` si `deadline < hoy`, `unknown` si no hay `deadline`. Se recalcula en cada ejecución de la ingesta, porque una convocatoria abierta se cierra sola con el paso de los días.
- `cancelled` (añadido el 15 nov): la BDNS no tiene un campo de anulación. `normalize.py` marca como anulada una convocatoria si su título dice `ANULADA`/`ANULADO` (o `ANUL·LADA`) o si uno de sus anuncios "deja sin efecto" o "anula" la convocatoria. Solo se miran los títulos, porque el texto de los extractos dice cosas como "siendo anuladas las restantes [solicitudes]". El recálculo diario nunca cambia una `cancelled`. Para volver a mapear lo ya cargado sin llamar a la BDNS: `python -m worker.normalize --from-db`.
- *Opcional para más adelante:* convertir `deadline_text` ("15 días hábiles desde la publicación…") en una fecha usando la fecha de publicación del extracto.

### Qdrant

- Colección `grant_chunks`, distancia **cosine**, tamaño del vector = dimensión del modelo de embeddings (768 por defecto).
- Un punto por fragmento de texto. Payload: `grant_id` (bdns_code), `chunk_index`, `chunk_text`, `region`, `deadline` (como timestamp, para poder filtrar por rango), `beneficiary_types`.
- Crear índices de payload para `region`, `deadline` y `beneficiary_types`.
- Troceado: unos 800 caracteres con 100 de solapamiento, cortando entre palabras; el título va siempre en el primer fragmento.
- **Texto que se trocea** (decidido el 11 nov): una cabecera (título, ámbito, a quién va dirigida, plazo) y después:
  - si hay extracto: el extracto oficial (`full_text`) → `text_source = 'extract'`;
  - si no lo hay: finalidad, órgano convocante, título de las bases reguladoras e inicio del plazo, sacados de `raw` → `text_source = 'fields'`.
- **Reindexado:** en cada carga se recalcula `text_hash`. Si cambia (p. ej. llega el extracto días después, o cambia `EMBEDDING_MODEL`), se borran todos los puntos de esa convocatoria en Qdrant y se vuelve a embeber. Si no cambia, no se toca. Como la región, los beneficiarios y el plazo van en la cabecera, un cambio en los filtros también reindexa.

---

## 6. APIs

### Rutas públicas del gateway

| Ruta | Método | Auth | Destino |
| --- | --- | --- | --- |
| `/api/auth/register` | POST | No | users-service |
| `/api/auth/login` | POST | No | users-service (devuelve JWT) |
| `/api/me` | GET, PATCH | Sí | users-service (usuario + perfil) |
| `/api/me/recommendations` | GET | Sí | users-service → search-service ("Convocatorias para ti": las 5 de su perfil, con el motivo) |
| `/api/favorites` | GET, POST | Sí | users-service (guardadas) |
| `/api/favorites/{id}` | PATCH, DELETE | Sí | users-service |
| `/api/alerts` | GET, POST | Sí | users-service |
| `/api/alerts/{id}` | PATCH, DELETE | Sí | users-service (PATCH: frecuencia) |
| `/api/alerts/matches?unseen=` | GET | Sí | users-service (novedades de las alertas) |
| `/api/alerts/matches/count` | GET | Sí | users-service (contador de la cabecera) |
| `/api/alerts/matches/{id}` | PATCH | Sí | users-service (marcar como vista) |
| `/api/alerts/check` | POST | Sí | users-service ("Comprobar ahora", para la demo) |
| `/api/grants/search?q=&region=&beneficiary=&deadline_after=&include_closed=&limit=&approximate=` | GET | No | search-service |
| `/api/grants/{bdns_code}` | GET | No | search-service (detalle + resumen IA) |
| `/api/assistant/chat?stream=` | POST | Sí | search-service (asistente RAG, tarea 3.5; límite propio de 10 por minuto) |
| `/api/alerts/matches/seen` | POST | Sí | users-service (marcar todas las novedades como vistas) |
| `/api/health` | GET | No | gateway (estado de los servicios y `last_ingest_ok_at`, fin de la última carga correcta). `status`: `ok`; `error` (503) si un servicio no responde; `degraded` (200, con `warnings`) si todo responde pero la última carga correcta tiene más de 48 h o no hay ninguna (29 nov) |
| `/api/docs` | GET | No | Swagger UI con las specs de ambos servicios |
| `/api/graphql` | POST, GET | No | search-service (GraphQL de solo lectura, tarea 4.7: `searchGrants` y `grant`, los mismos resultados que REST; límite general). GraphiQL en `/graphiql/`, servido por el gateway sin CDN |

**Registro y login** (tarea 2.1). `POST /auth/register` (`email`, `password` de 8 a 72 caracteres, `name`) crea el usuario y su perfil vacío y devuelve lo mismo que el login, `{ token, user }`, para que la SPA entre sin pedir la contraseña otra vez. El email se guarda en minúsculas. El JWT lleva `sub` = id del usuario, caduca según `JWT_EXPIRES_IN` y se firma con `JWT_SECRET`, el mismo con el que lo comprobará el gateway. Errores: 409 `EMAIL_TAKEN`, 401 `INVALID_CREDENTIALS` (el mismo para email desconocido y contraseña incorrecta) y 422 `VALIDATION_ERROR`.

**Rutas protegidas de users-service** (tarea 2.2). No ven el JWT: el gateway lo comprueba y manda el id en `X-User-Id`; sin esa cabecera (o si no es un uuid) responden 401 `UNAUTHORIZED`. Cada consulta filtra por ese id, así que un usuario nunca ve ni cambia filas de otro (404).
- `GET /me` devuelve `{ id, email, name, created_at, profile: { region, beneficiary_type, age_range, interests, language } }`. `PATCH /me` cambia solo los campos enviados (`name` y los del perfil; los del perfil se borran con `null`). Valores: `region` = una de las 19 comunidades o `España` (los mismos de grants-db, para usarla como filtro de búsqueda); `beneficiary_type` = `persona_fisica`, `asociacion`, `pyme_autonomo` o `gran_empresa`; `age_range` = `under_18`, `18_25`, `26_35`, `36_50`, `51_65` u `over_65`; `language` = `es`, `eu` o `en`; `interests`, de la lista fija de 13 (ver "Recomendaciones por perfil" más abajo; antes, texto libre).
- `GET /favorites` → `{ favorites: [...] }`, primero el plazo más cercano y al final las que no tienen fecha. `POST /favorites` con `grant_id` (código BDNS), `title_snapshot` y, si se quiere, `deadline_snapshot`, `status` y `notes`: la copia del título y el plazo la manda el cliente, que ya los muestra; 409 `ALREADY_SAVED` si ya está guardada. `PATCH /favorites/{id}` cambia `status` y `notes`; `DELETE` responde 204.
- `GET /alerts` → `{ alerts: [...] }`, la más nueva primero. `POST /alerts` con `query_text` (2–500 caracteres), `filters` (`region`, `beneficiary`, los mismos que `/grants/search`) y `frequency` (`weekly` por defecto). `DELETE /alerts/{id}` responde 204 (y borra sus coincidencias).
- **Alertas, tarea 3.3.** `PATCH /alerts/{id}` cambia `frequency`. `GET /alerts/matches?unseen=true` → `{ matches: [...] }` (convocatoria, copia del título y del plazo, y la consulta de la alerta; las más nuevas primero y, en una misma comprobación, por puntuación), `GET /alerts/matches/count` → `{ unseen }`, `PATCH /alerts/matches/{id}` con `{ seen: true|false }`. `POST /alerts/check` comprueba ya todas las alertas del usuario → `{ checked, new_matches }`; 409 `CHECK_IN_PROGRESS` si hay otra comprobación en marcha y 503 `SERVICE_UNAVAILABLE` si search-service no responde. **El job** (`users-service/src/alerts-job.js`) usa el mismo patrón que la ingesta: una comprobación 60 s después de arrancar y luego cada 15 minutos, que ejecuta las alertas que tocan (diarias: comprobadas hace 24 h o más; semanales: 7 días). Llama a `/internal/match` con `since = last_checked_at` (la primera vez, 7 días antes de crear la alerta) y guarda las nuevas en `alert_matches` (`UNIQUE (alert_id, grant_id)`: nunca dos veces). Nunca dos a la vez: *advisory lock* de PostgreSQL en users-db (también frente a "Comprobar ahora") y una marca en el proceso. Si search-service no responde, se para y las alertas siguen pendientes para la próxima comprobación.
- **Recomendaciones por perfil** ("Convocatorias para ti", opcional 2 de la sección 9, 29 nov). `interests` pasa a ser una lista fija de 13 (`educacion`, `movilidad`, `investigacion`, `emprender`, `empleo`, `innovacion`, `vivienda`, `familia`, `social`, `cultura`, `deporte`, `medio_ambiente`, `agricultura`; con sus búsquedas en `common/interests.py`, que usan search-service y `DEMO_QUERIES` del worker, y los mismos ids en `users-service/src/schemas/common.js` y `client/src/filters.ts`). En el cliente: página **Mi perfil** (`/mi-perfil`, en el menú) y sección **Convocatorias para ti** en la portada, solo con sesión. Cada interés tiene una búsqueda escrita a mano con las palabras de una convocatoria (sin LLM), con variantes según quién la pide (p. ej. `empleo` para un autónomo busca ayudas a la contratación) y para jóvenes (`under_18` a `26_35`, en vivienda y empleo). `GET /me/recommendations` → `{ status, national_only, recommendations }`: `status` = `ok`, `empty_profile` (sin intereses: no se busca) o `no_clear_results` (ninguna llega al mínimo). Cada interés se busca por separado con los filtros del perfil (región y estatales, tipo de solicitante y `sin_especificar`, sin cerradas ni anuladas) y se toma **uno de cada interés por turnos**, sin repetir ni dar dos de la misma convocatoria (4.6); las puntuaciones de búsquedas distintas no se comparan. **Sin región en el perfil, solo las estatales** (`national_only: true`): una municipal de otra comunidad solo la pueden pedir sus vecinos. 503 `SERVICE_UNAVAILABLE` si search-service no responde.
- Una petición sin cuerpo no debe llevar `Content-Type: application/json` (Fastify responde 400): a tener en cuenta en `api.ts` (2.4).

**Gateway** (tarea 2.3). Una tabla de rutas (`gateway/src/routes.js`) reenvía `/api/auth`, `/api/me`, `/api/favorites` y `/api/alerts` a users-service y `/api/grants` a search-service, quitando el `/api`. Lo que no está en la tabla (los `/health`, `/openapi.json` e `/internal/...` de los servicios) no se puede alcanzar desde fuera, tampoco con `..` en la ruta (400).
- En las rutas protegidas comprueba el JWT (`Authorization: Bearer <token>`, firma y caducidad) y manda su `sub` en `X-User-Id`. La cabecera `X-User-Id` que mande el cliente se borra siempre, y el token no llega a los servicios. Sin token o con uno no válido: 401 `UNAUTHORIZED`.
- Límite de peticiones por IP: 100 por minuto en todas las rutas, 10 por minuto en `/api/auth/*` y 10 por minuto en `/api/assistant/*` (cada respuesta ocupa el LLM unos segundos). Al pasarse: 429 `RATE_LIMITED`.
- Si un servicio no responde: 503 `SERVICE_UNAVAILABLE` con su nombre. Los errores de los servicios se devuelven tal cual.
- `/api/docs` (Swagger UI) y `/api/openapi.json`: una sola spec con `/api/health` y las rutas públicas de los dos servicios, leída de sus `/openapi.json` en cada petición. Las protegidas aparecen con el candado (Bearer) en vez de la cabecera `X-User-Id`. Si un servicio está caído, la spec se abre igual, con un aviso.
- **El gateway sirve también la SPA** (decidido el 20 nov): su `Dockerfile` tiene dos etapas, la primera compila `client/` (`npm ci` + `npm run build`) y la segunda copia `client/dist` a la imagen, así que `docker compose up --build` lo deja todo listo en `http://localhost:8080`. `@fastify/static` sirve los archivos (los de `/assets`, con *hash* en el nombre, con caché larga); cualquier GET fuera de `/api` que no sea un archivo devuelve `index.html`, para que recargar `/grants/123` funcione. Las rutas `/api` desconocidas siguen dando el 404 en JSON. Sin `CLIENT_DIR` (los tests, o el gateway fuera de Docker) solo sirve la API.
- **Dos formas de usar el cliente** (también en el README): la demo, todo en `http://localhost:8080` con `docker compose up --build`; y el desarrollo, `npm run dev` en `client/` (Vite en `:5173`, con recarga al guardar, que reenvía `/api` al gateway de Docker).

**Comportamiento de `/grants/search`** (decidido el 15 nov). Los filtros son **inclusivos**: nunca ocultan una convocatoria que podría servir.

| Parámetro | Qué devuelve |
| --- | --- |
| `q` (obligatorio, 2–500 caracteres) | Búsqueda semántica: un resultado por convocatoria, el mejor fragmento como `snippet`, ordenados por `score` |
| `region` | Las de esa comunidad autónoma **y también las de ámbito `España`**, porque una convocatoria estatal vale para cualquier región. Las de región `NULL` (locales sin comunidad conocida) solo salen sin este filtro |
| `beneficiary` | Las de ese tipo **y también las `sin_especificar`** |
| `deadline_after` | Plazo ese día o después **y también las que no tienen fecha de plazo** (`status = 'unknown'`; la BDNS a menudo da el plazo solo en texto) |
| `include_closed` (por defecto `false`) | Con `false` se excluyen las `closed` (plazo anterior a hoy). Las `unknown` siguen apareciendo |
| `limit` (1–50, por defecto 10) | Número máximo de convocatorias |
| `approximate` (por defecto `false`; tarea 4.2) | Con `true`, devuelve los resultados aunque ninguno llegue a la puntuación mínima (ver abajo), con `approximate: true` en la respuesta |

Las convocatorias `cancelled` **no se devuelven nunca**. Los parámetros no válidos devuelven 422 con `code = "VALIDATION_ERROR"`.

**Puntuación mínima** (tarea 4.2): si ni el **mejor** resultado llega a `SEARCH_MIN_SCORE` (0,47, calibrado en `docs/search-eval.md`), la respuesta trae `results: []` y `approximate_available: true`, y la SPA muestra "No hay resultados claros para tu búsqueda" con el botón "Ver resultados aproximados" (pide lo mismo con `approximate=true` y marca cada resultado como "Poco relevante"). Si el mejor llega, se devuelven todos como siempre: el mínimo solo decide si la búsqueda ha encontrado algo, así que las consultas que ya funcionaban no cambian. La respuesta incluye también `min_score`.

**Convocatorias casi idénticas** (tarea 4.6): las del mismo grupo (`variant_key`) salen una sola vez, la de mejor puntuación, con `variant_count` (cuántas más hay, sin contar las anuladas ni, salvo `include_closed`, las cerradas); la SPA muestra "y N más de la misma convocatoria". El detalle trae `variants` (código, título, plazo y estado de las demás, sin las anuladas) y la SPA las enlaza en "Más de la misma convocatoria". `/internal/match` también agrupa: una alerta informa de cada grupo una vez.

**`/grants/{bdns_code}`** (tarea 1.7): todos los datos de la convocatoria (los de la tabla `grants` más finalidad, bases reguladoras, su enlace y la sede electrónica, sacados de `raw`), el extracto oficial como `extract` y el resumen IA (`null` hasta la 3.1). Devuelve también las `cancelled`, con ese estado, para que una convocatoria guardada se pueda abrir aunque se haya anulado. 404 `NOT_FOUND` si el código no existe; 422 si no es numérico.

**`status` se calcula al leer** a partir de `deadline` y la fecha de hoy (salvo `cancelled`), en la búsqueda y en el detalle. Así es correcto aunque la última ingesta sea de hace días.

### Rutas internas (solo dentro de la red Docker)

| Ruta | Servicio | Uso |
| --- | --- | --- |
| `POST /internal/match` | search-service | users-service envía `query_text`, `filters` y `since` de una alerta y recibe las convocatorias cargadas, o con su texto cambiado, después de `since` (`GREATEST(first_seen_at, indexed_at)`), sin cerradas ni anuladas y con puntuación ≥ `MATCH_MIN_SCORE` (0,55; calibrado en `docs/search-eval.md`). El gateway no la publica (404) |
| `POST /internal/recommend` | search-service | users-service envía los `interests`, `region`, `beneficiary` y `age_range` del perfil (nunca el nombre ni el email) y recibe hasta 5 convocatorias abiertas o sin fecha, cada una con los intereses que la encontraron y un `reason` en español. Puntuación mínima `RECOMMEND_MIN_SCORE` (0,55, la de las alertas). El gateway no la publica (404) |
| `GET /internal/grants?codes=a,b,c` | search-service | Detalles en lote para la lista de guardados |

### Formato de respuesta de búsqueda

```json
{
  "query": "estudiante de máster en Bilbao, Erasmus",
  "results": [
    {
      "bdns_code": "916969",
      "title": "...",
      "issuing_body": "...",
      "region": "País Vasco",
      "deadline": "2026-11-15",
      "status": "open",
      "score": 0.82,
      "snippet": "fragmento más relevante",
      "has_summary": true
    }
  ]
}
```

`status` es `open`, `closed` o `unknown` (`closed` solo con `include_closed=true`).

Errores en todos los servicios con el mismo formato: `{ "error": { "code": "NOT_FOUND", "message": "..." } }`.

---

## 7. Fuentes de datos externas

### BDNS: Base de Datos Nacional de Subvenciones (fuente principal)

- API REST pública, sin clave, respuestas en JSON (UTF-8).
- URL base: `https://www.infosubvenciones.es/bdnstrans/api`
- Documentación Swagger: `https://www.infosubvenciones.es/bdnstrans/doc/swagger` (spec OpenAPI en `.../bdnstrans/estaticos/doc/snpsap-api.json`).
- **Verificado en la tarea 1.1; detalle completo en `docs/architecture.md`.** Endpoints que se usan:
  - Lista: `GET /convocatorias/busqueda?vpd=GE&fechaDesde=DD/MM/YYYY&fechaHasta=DD/MM/YYYY&page=0&pageSize=1000`. Las fechas van en **`DD/MM/YYYY`** (ISO da error 400) y `page` empieza en 0.
  - Detalle: `GET /convocatorias?vpd=GE&numConv={codigo}` (204 vacío si no existe).
- Ficha pública de una convocatoria: `https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/{codigo}` (usar como `source_url`).
- **El campo `abierto` no significa "abierta ahora"** sino "se puede solicitar indefinidamente". El estado se calcula a partir de `fechaFinSolicitud` (columna `status`, sección 5).
- Guarda siempre la respuesta original en `grants.raw` (JSONB), incluidos los códigos NUTS originales de las regiones.

**Qué se ingiere (decidido el 9 nov):**

- **Solo convocatorias de concurrencia competitiva** (`tipoConvocatoria` empieza por "Concurrencia"). Unas 5 de cada 6 son concesiones directas a una entidad concreta, que no sirven a un usuario.
- La API no permite filtrar por tipo de convocatoria (lo he comprobado en la spec; `instrumentos` no sirve). Para ahorrar llamadas de detalle, un **prefiltro por título** descarta las directas evidentes (`CONVENIO…`, `SN …`, `…NOMINATIVA…`, `CONCESIÓN DIRECTA…`). Elimina un 50 % de la lista sin perder ninguna competitiva en la muestra. El filtro definitivo se hace con `tipoConvocatoria` del detalle.
- **Ventana:** `INGEST_INITIAL_DAYS=30` (unas 6.000 entradas en la lista y unas 3.000 llamadas de detalle). **Durante el desarrollo se usan 7 días**; la carga completa de 30 días se hace una sola vez, al final de la tarea 1.5.
- **Cargas nocturnas** (añadido en la 1.5): `INGEST_UPDATE_DAYS=14`. Cada noche se vuelven a mirar los últimos 14 días para recoger las convocatorias nuevas y los extractos que la BDNS añade días después. Gracias a la caché, solo se piden los detalles nuevos y los que aún no tienen extracto.
- **Cargas perdidas** (16, 17 y 18 nov): cada carga se guarda en `ingest_runs`. **Al arrancar y después cada 15 minutos, el worker** marca como `failed` las filas `running` que quedaron de un apagado a mitad de carga y, si no hay ninguna carga `ok` en las últimas 24 h, **lanza una de recuperación en segundo plano**, sin esperar a las 3:00. Si la última carga terminó en `failed` hace menos de 1 hora, espera: con la BDNS caída se reintenta cada hora, no cada 15 minutos (las cortadas por un apagado, `interrupted`, no cuentan). Esta única comprobación cubre los reinicios, las suspensiones y una carga de las 3:00 perdida o fallida: mientras el portátil duerme, la máquina virtual de Docker se suspende y el temporizador de APScheduler se para con ella, así que la tarea de las 3:00 se retrasa horas; la de 15 minutos hace que el planificador despierte como mucho 15 minutos después que el equipo. Si la última carga correcta es de hace más de 14 días, la ventana se amplía para cubrir el hueco (como mucho `INGEST_INITIAL_DAYS`). Nunca hay dos cargas a la vez: `max_instances=1` en APScheduler y un *advisory lock* de PostgreSQL, que también cubre un `--once` manual. La tarea de las 3:00 sigue con `misfire_grace_time=None` y `coalesce=True`. **Antes de la 4.2 y la demo (4.5)** conviene comprobar en `/api/health` que `last_ingest_ok_at` es reciente.
- **Máximo 1 petición por segundo** y caché en disco de todas las respuestas. Cada respuesta de la API incluye un aviso de que se puede restringir el acceso en caso de abuso.

**Cómo se mapea:**

- `full_text` = extracto oficial `anuncios[].texto` sin HTML. Es el texto que se trocea para los embeddings y el que lee el LLM.
- `region` = **una comunidad autónoma, `España` o `NULL`** (regla del 18 nov, en `worker/regions.py`):
  1. Si los códigos NUTS dan una sola comunidad, esa (p. ej. `ES21 - PAÍS VASCO` → `País Vasco`, `ES243 - Zaragoza` → `Aragón`).
  2. Si no (`ES - ESPAÑA`, `TODO EL MUNDO`, varias comunidades o ninguna), `España` **solo si el órgano es del Estado** (`organo.nivel1 = ESTADO`). **Ajuste del 29 nov:** si una estatal nombra comunidades concretas en vez de `ES`/`TODO EL MUNDO`, toma esa comunidad si es una (también con un código de fuera de Europa, `XXX`) y `NULL` si son varias, porque `region` es un solo valor (936166, premios de FP de Ceuta y Melilla; 935165).
  3. Si no, la comunidad del órgano convocante: la autonómica por su nombre; ayuntamientos y diputaciones con el catálogo de entidades locales de la BDNS (`/organos/agrupacion?idAdmon=L`, guardado en `worker/data/local_bodies.json`; se actualiza con `python -m worker.regions --update-catalog`); universidades y otros por el lugar del final del nombre ("Universidad de Alicante").
  4. Si no se puede, `NULL`: solo aparece en búsquedas sin filtro de región.
  Motivo: muchos ayuntamientos y universidades declaran `ES - ESPAÑA` en la BDNS y, como `España`, saltaban el filtro de región (hallazgo 1 de la 1.8).
- `deadline` = `fechaFinSolicitud`; si es NULL, el plazo en texto (`textFin`) va a `deadline_text`.
- `max_amount_eur` se queda a NULL; la interfaz muestra `budget_eur`.

### BOE: datos abiertos (enriquecimiento, prioridad secundaria)

- Sumario diario: `GET https://www.boe.es/datosabiertos/api/boe/sumario/{AAAAMMDD}` con la cabecera `Accept: application/json`.
- Los extractos de convocatorias suelen publicarse en la sección V-B con el texto "Extracto de la ...". Muchos incluyen el identificador BDNS (`BDNS (Identif.): NNNNNN`). Úsalo para enlazar con el `bdns_code` existente y guardar `boe_id` y `full_text`.
- **Opcional (decidido el 9 nov):** la BDNS ya trae el texto del extracto en `anuncios[].texto`, así que el BOE no es necesario. El prototipo funciona solo con la BDNS.

### LLM (resúmenes y asistente)

- Adaptador `search-service/app/llm/provider.py` con una interfaz única: `summarize(grant) -> str` y `answer(question, chunks) -> str`.
- Implementaciones: `gemini.py` y `anthropic.py`. Se elige con `LLM_PROVIDER` y `LLM_MODEL`.
- **Prompt del resumen:** responder solo a partir del texto de la convocatoria. Salida en español: qué es, para quién, cuánto, plazo y requisitos clave, en 5 viñetas como máximo. Si un dato no aparece en el texto, decir "no especificado"; no inventarlo.
- Las respuestas del asistente siempre enlazan con `source_url` e incluyen el aviso "Orientación, no asesoramiento legal".
- Nunca enviar datos personales del usuario al LLM.

---

## 8. Variables de entorno (`.env.example`)

```
# Gateway
GATEWAY_PORT=8080
JWT_SECRET=change-me
JWT_EXPIRES_IN=7d
USERS_SERVICE_URL=http://users-service:3001
SEARCH_SERVICE_URL=http://search-service:8000

# users-service
USERS_DB_URL=postgres://grantlens:grantlens@users-db:5432/users

# search-service / ingestion-worker
GRANTS_DB_URL=postgresql://grantlens:grantlens@grants-db:5432/grants
QDRANT_URL=http://qdrant:6333
EMBEDDING_MODEL=sentence-transformers/paraphrase-multilingual-mpnet-base-v2
LLM_PROVIDER=gemini            # gemini | anthropic
LLM_MODEL=                     # rellenar con el nombre de modelo actual del proveedor
GEMINI_API_KEY=
ANTHROPIC_API_KEY=

# ingestion-worker
BDNS_BASE_URL=https://www.infosubvenciones.es/bdnstrans/api
BOE_BASE_URL=https://www.boe.es/datosabiertos/api
INGEST_CRON=0 3 * * *          # cada noche a las 3:00
INGEST_INITIAL_DAYS=30         # en la primera carga, convocatorias de los últimos N días (7 durante el desarrollo)
INGEST_UPDATE_DAYS=14          # en las cargas nocturnas: últimos N días (recoge los extractos que llegan tarde)
```

`.env` va en `.gitignore`. **Nunca subas claves al repositorio.**

> Nota (tarea 0.1): en el `.env.example` real los comentarios van en su propia línea y `INGEST_CRON` va entre comillas, para que Docker Compose y `python-dotenv` lo lean igual.

---

## 9. Calendario y tareas

**Supuesto de ritmo:** unas **10 horas por semana**, por ejemplo 1–2 h entre semana y algo más el fin de semana, trabajando con Claude Code. Las duraciones incluyen pedirle la tarea a Claude Code, **revisar y entender el código**, probarlo y hacer commit. Si un día no puedes, mueve esa tarea al siguiente hueco; lo importante es el orden, no el día exacto.

**Total estimado:** unas 60 h de núcleo + unas 3 h de margen opcional, en 6 semanas.

### Calendario de un vistazo

| Semana | Fechas | Fase | Horas | Al final de la semana tienes… |
| --- | --- | --- | --- | --- |
| 1 | mié 4 – dom 8 nov | 0 · Esqueleto | 6 h | Todos los contenedores arrancando con `docker compose up` |
| 2 | lun 9 – dom 15 nov | 1 · Datos | 11 h | Convocatorias reales de la BDNS en PostgreSQL y Qdrant |
| 3 | lun 16 – dom 22 nov | 1 · Búsqueda + 2 · Usuarios | 11,5 h | Búsqueda semántica funcionando; registro y login |
| 4 | lun 23 – dom 29 nov | 2 · Gateway + cliente | 11 h | La SPA busca y muestra detalles a través del gateway |
| 5 | lun 30 nov – dom 6 dic | 2 · Cierre + 3 · IA | 10,5 h | Flujo completo con guardados, resúmenes IA y alertas |
| 6 | lun 7 – dom 13 dic | 3 · BOE + 4 · Entrega | 10 h | Exportación de los datos de demo (sáb 12), demo ensayada y vídeo de respaldo (4.1–4.4a adelantadas al 24–29 nov) |
| — | lun 14 – mar 15 dic | Margen | — | Solo arreglos de última hora y entrega |

> **Ojo con la fecha de entrega:** el enunciado dice "Wednesday, 15 December 2026", pero el 15 de diciembre de 2026 es **martes**. Confirma con el profesor si es el martes 15 o el miércoles 16. Este plan apunta al **martes 15** por seguridad.

### Fase 0 · Esqueleto (mié 4 – dom 8 nov) · 6 h

| # | Tarea | Fecha | Duración | Depende de |
| --- | --- | --- | --- | --- |
| 0.1 | Crear el repositorio **privado** en GitHub, clonarlo, añadir `.gitignore`, `.env.example` y la estructura de carpetas de la sección 4 | jue 5 nov | 1 h | — |
| 0.2 | `docker-compose.yml` con los 7 contenedores; PostgreSQL ×2 y Qdrant arrancando | jue 5 – vie 6 nov | 2 h | 0.1 |
| 0.3 | Endpoint `/health` en cada servicio (Fastify y FastAPI) y `/api/health` en el gateway | sáb 7 nov | 2 h | 0.2 |
| 0.4 | Migraciones SQL que se aplican al arrancar | dom 8 nov | 1 h | 0.2 |

**Hecho cuando:** `docker compose up` arranca todo y `GET localhost:8080/api/health` devuelve todos los servicios en `ok`.

### Fase 1 · Capa de datos y búsqueda (lun 9 – mié 18 nov) · 16,5 h, la más importante

| # | Tarea | Fecha | Duración | Depende de |
| --- | --- | --- | --- | --- |
| 1.1 | Leer el Swagger de la BDNS, hacer llamadas de prueba y documentar en `docs/architecture.md` los endpoints que se usarán | lun 9 nov | 2 h | — |
| 1.2 | `ingestion-worker/bdns.py`: descarga de los últimos `INGEST_INITIAL_DAYS` días con paginación, reintentos y caché (+ migración `002`: `deadline_text`, `status`) | mar 10 – mié 11 nov | 3 h | 1.1 |
| 1.3 | `normalize.py`: mapear la respuesta a la tabla `grants` (upsert por `bdns_code`) | jue 12 nov | 2 h | 1.2, 0.4 |
| 1.4 | `chunk_embed.py`: trocear, generar embeddings y hacer upsert en Qdrant | vie 13 – sáb 14 nov | 3 h | 1.3 |
| 1.5 | Ejecución programada (APScheduler) + comando `--once`; **primera carga real** | dom 15 nov | 1 h | 1.4 |
| 1.6 | search-service: `GET /grants/search` (consulta → Qdrant con filtros → unir metadatos) | lun 16 – mar 17 nov | 3 h | 1.5 |
| 1.7 | search-service: `GET /grants/{bdns_code}` y revisar que el OpenAPI de `/docs` quede limpio | mar 17 nov | 1 h | 1.6 |
| 1.8 | `docs/search-eval.md`: 10 consultas de prueba y medir cuántas aciertan en el top 5. **Para cada consulta, comprobar antes con SQL en grants-db si existe alguna convocatoria relevante**, para distinguir "la búsqueda falla" de "no hay datos" | mié 18 nov | 1,5 h | 1.6 |
| 1.9 | *Opcional:* **Texto de los PDF**. Descargar el PDF de las convocatorias sin extracto (`documentos`), sacar su texto y guardarlo con `text_source = 'pdf'`. **Aprobada el 18 nov** tras la 1.8 (límite ~3 h): pypdf sin OCR, 1 pet./s, caché | mié 18 nov | 3 h | 1.8 |

**Hecho cuando:** hay al menos unos cientos de convocatorias reales cargadas y una consulta en lenguaje natural devuelve resultados razonables.

**Riesgo:** si la API de la BDNS da problemas, se nota aquí. **Si el lun 16 la carga real todavía no funciona, avísame** y replanificamos antes de seguir.

### Fase 2 · Servicios y cliente (jue 19 nov – mar 1 dic) · 20,5 h

| # | Tarea | Fecha | Duración | Depende de |
| --- | --- | --- | --- | --- |
| 2.1 | users-service: registro y login (bcrypt + JWT) | jue 19 – vie 20 nov | 3 h | 0.4 |
| 2.2 | users-service: `GET/PATCH /me`, CRUD de favoritos y alertas, JSON Schema por ruta, OpenAPI con `@fastify/swagger` | sáb 21 – dom 22 nov | 3 h | 2.1 |
| 2.3 | Gateway: proxy de todas las rutas, validación del JWT, rate limit y Swagger UI agregado en `/api/docs` | lun 23 – mar 24 nov | 3 h | 2.2, 1.7 |
| 2.4 | SPA base: Vite, router, `api.ts` (fetch + JWT) y vista de login/registro | mié 25 – jue 26 nov | 3 h | 2.3 |
| 2.5 | Vista **Búsqueda**: caja de texto, filtros y lista de resultados | vie 27 – sáb 28 nov | 3 h | 2.4 |
| 2.6 | Vista **Detalle**: datos clave, enlace a la fuente, botón Guardar | dom 29 nov | 2 h | 2.5 |
| 2.7 | Vista **Mis ayudas**: guardadas con estado editable y próximos plazos | lun 30 nov | 2 h | 2.6 |
| 2.8 | Responsive, accesibilidad básica y prueba del flujo completo | mar 1 dic | 1,5 h | 2.7 |

**Hecho cuando:** un usuario se registra, busca, abre una convocatoria, la guarda y la ve en "Mis ayudas", todo pasando por el gateway.

**Mejoras opcionales de la 2.8** (de la revisión con Modern Web Guidance del 20 nov, `docs/frontend-review.md`; solo si sobra tiempo): modo oscuro (C6), mover `.visually-hidden` y `.stack` a `@layer utilities` (C4), propiedades lógicas (`inline-size`, `max-inline-size`…, L4), `overflow: clip` en lugar de `hidden` donde solo se recorta (L3) y botón "Mostrar contraseña" en login y registro (F2).

### Fase 3 · Inteligencia (mié 2 – mar 8 dic) · 9 h (+3 h opcionales)

| # | Tarea | Fecha | Duración | Depende de |
| --- | --- | --- | --- | --- |
| 3.1 | Elegir proveedor y modelo, crear la API key, adaptador LLM y generación de `ai_summary` en la ingesta (con límite por ejecución). **Solo para convocatorias con `text_source` = `extract` o `pdf`** | mié 2 – jue 3 dic | 3 h | 1.5 |
| 3.2 | Mostrar el resumen en la vista Detalle con la etiqueta "Resumen generado por IA" | vie 4 dic | 1 h | 3.1, 2.6 |
| 3.3 | Alertas: job diario + `/internal/match` y aviso en la app de las coincidencias nuevas | sáb 5 – dom 6 dic | 3 h | 2.2, 1.6 |
| 3.4 | *Opcional:* enriquecimiento con el BOE (la BDNS ya trae el extracto; **solo si todo lo anterior funciona**) | lun 7 dic | 2 h | 1.5 |
| 3.5 | *Opcional:* asistente "¿Cumplo los requisitos?" con RAG | mar 8 dic (festivo) | 3 h | 3.1 |
| 3.6 | *Opcional:* **reescritura de la consulta con el LLM** antes de embeberla, al estilo de las convocatorias ("quiero montar mi negocio" → "ayudas al autoempleo y al inicio de actividad"). Motivo: las consultas en primera persona puntúan peor (hallazgo 2 de `docs/search-eval.md`). **Probada y descartada el 25 nov:** sube la puntuación pero no la relevancia (Q6 de 4/5 a 2/5); el código queda desactivado (`QUERY_REWRITE=false`) | 25 nov | 2 h | 3.1, 1.6 |

**Hecho cuando:** las convocatorias muestran su resumen IA y una alerta guardada detecta convocatorias nuevas.

**Nota (22 nov), para la 3.6 o la 4.2:** umbral de puntuación mínima en `/grants/search`. **Hecho en la 4.2** (0,47 sobre el mejor resultado; sección 6 y `docs/search-eval.md`).

### Fase 4 · Pruebas y entrega (mar 24 – dom 29 nov, y sáb 12 – dom 13 dic) · 9 h

**Replanificada el 24 nov** (los tests de cada tarea ya existen, unos 414): 4.1, 4.2, 4.3 y el comando de la 4.4 se adelantan a esta semana; la exportación de los datos de demo y el ensayo, el 12 y 13 de diciembre, para que los datos sean lo más recientes posible.

| # | Tarea | Fecha | Duración | Depende de |
| --- | --- | --- | --- | --- |
| 4.1 | Auditoría de accesibilidad con `axe-core` (npm, dependencia de desarrollo del cliente) en Vitest sobre el HTML de cada vista; contraste comprobado con axe-core en Chrome (jsdom no calcula estilos); Ruff en los servicios Python | mar 24 – mié 25 nov | 2,5 h | Fase 2 |
| 4.2 | Repetir la evaluación de búsqueda (`search_eval.py`, columna con el nuevo P@5) y **umbral mínimo en `/grants/search`** calibrado con `--calibrate`. Si ningún resultado lo supera: "No hay resultados claros para tu búsqueda" y un botón "Ver resultados aproximados" que muestra los de puntuación más baja, marcados como poco relevantes. Las consultas buenas de `docs/search-eval.md` no deben cambiar | jue 26 nov | 1,5 h | 1.8 |
| 4.3 | `README.md` para arrancarlo desde un `git clone` limpio: requisitos (disco, GPU opcional), qué pasa la primera vez, comandos en PowerShell, `JWT_SECRET`, arquitectura, capturas, tests, fuentes de datos, limitaciones, problemas frecuentes y enlace a `/api/docs`. Borrar `docs/screenshots/visual-base$1.png` si nada lo referencia | vie 27 – sáb 28 nov | 2 h | — |
| 4.4a | Comando de datos de demo `--export` / `--load` (convocatorias con texto y resumen IA, reindexadas en Qdrant al cargar, sin llamar a la BDNS ni al LLM), probado cargándolo en una base de datos vacía | dom 29 nov | 1,5 h | 1.5 |
| 4.4b | **Exportación final de los datos de demo**, priorizando las convocatorias abiertas el día de la entrega o sin fecha de plazo que cubran las consultas de la demo | **sáb 12 dic** | 0,5 h | 4.4a |
| 4.7 | *Opcional, aprobada el 27 nov:* **endpoint GraphQL de solo lectura** (búsqueda y detalle, sin mutaciones), con GraphiQL. Criterio: para las 10 consultas de `search_eval.py`, GraphQL y REST dan los mismos resultados en el mismo orden | 27 nov | 3 h | 4.6 |
| 4.6 | *Añadida el 25 nov:* **agrupar convocatorias casi idénticas** en la búsqueda, el detalle y las alertas (como las 3 de Cantabria de la evaluación de la 3.6). Criterio: ninguna de las 10 consultas de prueba empeora en P@5 | 27 nov | 2,5 h | 4.2 |
| 4.5 | Ensayo de la demo de principio a fin desde un `git clone` limpio, con la lista de comprobación (perfil `ollama`, `/api/health` y `last_ingest_ok_at`, `ollama ps`, consultas de ejemplo comprobadas, plan B) y **grabación de un vídeo de respaldo de la demo completa** | sáb 12 – dom 13 dic | 1 h | todo |

**Hecho cuando:** un compañero puede clonar el repositorio, seguir el README y ver la app funcionando en menos de 10 minutos.

**Nota (22 nov), para la 4.1:** auditoría de accesibilidad con `axe-core` instalado por npm (dependencia de desarrollo del cliente) y ejecutado en los tests de Vitest sobre el HTML de cada vista. En la 2.8 se hizo con un script propio, porque cargar axe-core desde una CDN en la página lo bloqueó el control de permisos.

### Si vas con retraso, recorta en este orden

1. Asistente RAG (3.5), que ya es opcional.
2. Enriquecimiento con el BOE (3.4).
3. Alertas (3.3): deja solo el CRUD y explica el job en la defensa.
4. Responsive (parte de 2.8).

**No recortes nunca:** búsqueda semántica, gateway, los dos servicios, el login, el OpenAPI ni el README. Son los requisitos de la asignatura.

### Opcional (solo si vas adelantado, en este orden)

1. Asistente de elegibilidad con RAG.
2. Recomendaciones según el perfil (embedding del perfil → búsqueda).
3. Alertas por email.
4. Exportar plazos a calendario (`.ics`).
5. Endpoint GraphQL.
6. Login con Google (OAuth2).
7. Interfaz en euskera, castellano e inglés.

---

## 10. Convenciones

- **Idioma:** código, identificadores, commits y documentación técnica en **inglés**. Los textos de la interfaz, en español.
- **JavaScript/TypeScript:** ES modules, `async/await` (nunca callbacks), ESLint + Prettier.
- **Python:** type hints, Ruff para formato y lint, Pydantic para todos los modelos de entrada y salida.
- **Commits** pequeños y descriptivos (`feat(search): add region filter`), uno por tarea del plan.
- **Git lo hago yo** (decidido el 17 nov): Claude Code **no ejecuta `git add`, `git commit` ni `git push`** (bloqueados en `.claude/settings.json`). Sí puede usar `git status`, `git diff` y `git log` para consultar. Al terminar cada tarea me da:
  1. la lista de archivos creados, modificados o borrados;
  2. un mensaje de commit propuesto (formato convencional, en inglés, con el número de tarea), p. ej. `feat(search): add grant detail endpoint (task 1.7)`;
  3. los comandos listos para copiar: `git add -A`, `git commit -m "<mensaje>"` y `git push`.
- **Git y GitHub:** repositorio **privado** en GitHub desde el primer día. Trabajo directamente en `main` (proyecto individual); como mucho, una rama por fase si quiero probar algo arriesgado. **`git push` al final de cada sesión de trabajo**, para tener copia de seguridad. Al entregar, el repositorio se hace público o se invita al profesor.
- **Sin secretos** en el código ni en el historial de git.
- Cada endpoint nuevo se añade a su spec OpenAPI **en el mismo commit**.

---

## 11. Instrucciones para Claude Code

1. **Lee este plan entero antes de empezar** y trabaja fase a fase, en orden.
2. **No cambies decisiones de arquitectura** (servicios, bases de datos, lenguajes) sin preguntarme y explicar por qué.
3. Si algo de este plan es incorrecto (por ejemplo, un endpoint de la BDNS distinto del esperado), **dímelo y propón la corrección**. No lo arregles en silencio.
4. Antes de usar una API externa, **verifica su documentación actual**; no supongas rutas, parámetros ni nombres de modelo.
5. Al terminar cada tarea: ejecuta los tests que haya, comprueba que `docker compose up` sigue funcionando y **añade una fila en la sección Progreso** con la fecha y el número de tarea (p. ej. `1.3`). **No hagas commit ni push:** dime qué archivos has creado, modificado o borrado, propón un mensaje de commit (convencional, en inglés, con el número de tarea) y dame los comandos `git add -A`, `git commit -m "<mensaje>"` y `git push` listos para copiar (ver sección 10).
6. Al terminar cada fase, resúmeme en 5 líneas qué funciona, qué no y qué decisiones has tomado.
7. Prefiere soluciones simples. Es un prototipo académico: el código tiene que ser claro y fácil de explicar en la defensa.

---

## 12. Progreso

| Fecha | Fase | Qué se ha hecho | Notas |
| --- | --- | --- | --- |
| 2026-12-01 | 4 | **Entrega final, parte A: reestructuración.** Todo el código pasa a `src/` con `git mv` (gateway, users-service, search-service, ingestion-worker, common, grants-db, client, demo, `docker-compose.yml`, `.env.example`, `.dockerignore`, `ruff.toml`); en la raíz quedan `README.md` (nuevo, corto), `PLAN.md`, `docs/` y `presentation/` (vacía, con `.gitkeep`). `.claude/` y `CLAUDE.md` salen del repositorio (`git rm --cached`, a `.gitignore`) pero siguen en local; borrados dos `.gitkeep` que sobraban (`search-service/app/llm/`, vacía, y `users-service/src/schemas/`); las 11 capturas de `docs/screenshots/visual-base/` se enlazan desde `docs/frontend-review.md` (antes y después). Sin cambios de código salvo uno: el gateway resuelve `CLIENT_DIR` a ruta absoluta (`@fastify/static` no acepta una relativa), para poder servir el cliente fuera de Docker (+1 Vitest). `src/README.md` (el README anterior): tabla «In short» con lo que pide la entrega, «Trying the APIs» (REST y GraphQL con ejemplos), «Environment variables» (tabla), «Dependencies per service» y «Running without Docker». Ajustados `.gitignore`, `.claude/launch.json`, comentarios de los Dockerfiles y del compose, y las notas de `docs/` (rutas relativas a `src/`). `docs/final-figures.md` con las cifras para la presentación | **Datos intactos:** `docker compose down` (sin `-v`) antes de mover, los mismos 5 volúmenes `grantlens_*` después (el compose fija `name: grantlens`) y, al arrancar desde `src/`, las 2.286 convocatorias y los 1.987 resúmenes siguen ahí (2.371 y 2.008 al acabar, por la carga de recuperación que lanzó el worker). `/api/health` `ok`, SPA, `/api/docs` y `/graphiql/` en 200. **Tests:** 555 (cliente 142, gateway 49, users-service 79, search-service 130, worker 155), `tsc`, `ruff check` y `ruff format --check` limpios. **Sin Docker, probado en Windows:** PostgreSQL y Qdrant temporales (borrados al acabar), search-service con uvicorn, worker cargando los datos de demo (400 convocatorias, 3.687 fragmentos), users-service y gateway con `npm start` en `:8081`: búsqueda, registro, `/me`, GraphQL, SPA y GraphiQL bien. **Incidencias:** (1) el contenedor `ollama` antiguo apuntaba a la red borrada por el `down` (se lanzó sin el perfil); se quitó solo el contenedor, no su volumen; (2) tras el `git mv`, los `.exe` de los `.venv` (`pip.exe`) apuntan a la ruta antigua: `python -m pip` sí funciona (en el README); (3) un `git stash` mío chocó con los renombrados del índice; resuelto sin perder nada, y `git add -A` vuelve a registrar `spa.js` como renombrado. Comprobado después de quitar `.claude/` del repositorio: la regla de `settings.json` sigue bloqueando `git add` y la vista previa `client` de `launch.json` arranca. **Visto de paso, para la parte B:** un cuerpo que no es UTF-8 válido en `/api/graphql` da 500 en vez de 400 |
| 2026-11-29 | 4 | **Recomendaciones por perfil, parte 2 (cliente)** y tres arreglos previos. **Región:** `regions.state_region`: una estatal que nombra comunidades concretas toma esa comunidad, o `NULL` si son varias (`--from-db`: **cambian 2**, 936166 y 935165, de `España` a `NULL`, reindexadas). **Agrupación:** migración `010_variant_key_extracto.sql` (quita «Extracto (de la/del/de…)» del título normalizado): de 12 a **13 grupos** (34 → 36 convocatorias), **1 grupo nuevo**, 944168 + 944395. **`/api/health`:** `degraded` (200, con `warnings`) si la última carga correcta tiene más de 48 h o no hay ninguna. **Cliente:** página **Mi perfil** (`src/views/profile.ts`, ruta `/mi-perfil` con sesión y enlace en el menú): 13 intereses como casillas en un `<fieldset>` con `<legend>`, comunidad, tipo de solicitante y edad; solo guarda al pulsar «Guardar perfil» (`PATCH /api/me`) y lo anuncia en un `role="status"`. **Convocatorias para ti** en la portada (`src/views/recommendations.ts`), con sesión y sin búsqueda, antes de los ejemplos: 5 tarjetas con el motivo («Por tu interés en…»), perfil vacío («Cuéntanos qué te interesa» → Completar mi perfil), sin resultados claros, nota de «solo estatales» sin comunidad, y error con Reintentar. Catálogo de intereses movido a `common/interests.py`, y sus búsquedas (con variantes) añadidas a `DEMO_QUERIES`. Lista de la demo: rellenar el perfil de la cuenta de demo. +1 test de región y +1 de `DEMO_QUERIES` en el worker (155), +9 en search-service (130, la regla de «Extracto»), +3 Vitest en el gateway (48), +15 Vitest en el cliente (142: 12 de perfil y portada, 3 de axe) | **Criterio de la agrupación:** `search_eval.py` antes y después de la migración, **salida idéntica** (`diff` vacío): ninguna de las 10 consultas cambia. **944661 sigue aparte:** es otro registro de la misma serie («Advertidos errores en Extracto de la Orden…»), con su propio extracto, y la regla de «mismo texto» no lo une; en la lista de cultura salen 944661 y 944168 («y 1 más»). **En el navegador**, por el gateway, con una cuenta de prueba borrada al acabar: solo con el teclado, portada → «Completar mi perfil» → marcar intereses con Espacio y elegir los desplegables con las flechas → Intro en «Guardar perfil» (el foco se queda en el botón y se anuncia «Perfil guardado…») → enlace a la portada → 5 recomendaciones con su motivo (936166 ya no sale; entra 938418, de Euskadi). 375 y 320 px sin desbordamiento ni solapes en la cabecera con el enlace nuevo. Contraste: motivo 14,6:1, nota 12,5:1, enlaces 5,9:1 y 6,3:1. axe sin violaciones en jsdom (portada con recomendaciones, perfil vacío, sin resultados claros, Mi perfil antes y después de guardar). **Sin comprobar en Chrome con axe** (solo el cálculo de contraste a mano). **Aviso:** `modern-web-guidance` dice que su skill está desactualizada |
| 2026-11-29 | 4 | **Recomendaciones por perfil, parte 1 (backend)** (opcional 2 de la sección 9). **search-service:** `app/recommend.py` con la lista fija de 13 intereses y su búsqueda escrita a mano (variantes por tipo de solicitante y para jóvenes), y `POST /internal/recommend`: una búsqueda por interés con los filtros del perfil, mínimo 0,55 (`RECOMMEND_MIN_SCORE`), uno de cada interés por turnos sin repetir ni dar dos de la misma convocatoria, y `reason` en español ("Por tu interés en Cultura · De ámbito estatal"). **users-service:** `GET /me/recommendations` (`status` `ok` / `empty_profile` / `no_clear_results`, `national_only`; 503 si search-service no responde; solo manda intereses, región, tipo y edad), e `interests` del perfil pasa a la lista fija. El gateway ya la publicaba con `/api/me` (sale en `/api/docs` con candado). **Títulos:** `normalize.clean_title` deja el título en una línea con espacios simples (935394); `--from-db` aplicado: de 179 títulos con saltos o espacios dobles a 0, reindexados en la carga siguiente. **Arreglado de paso:** las cargas fallaban desde el 24 nov por un PDF con caracteres NUL (`PostgreSQL text fields cannot contain NUL`); `fill_pdf_texts` los quita antes de guardar (también los de la caché). +1 test de título y +1 de NUL en el worker (153), +15 en search-service (121), +9 Vitest en users-service (79) | **Top 5 real** por el gateway, tras la carga de hoy (`ok`, 656 actualizadas, 411 reindexadas, 49 resúmenes), con un usuario de prueba borrado al acabar; 0,1–0,3 s por petición. Estudiante País Vasco: 4 estatales (Luisa de Medrano, becas IGN, premios FP de Ceuta y Melilla, eTwinning) y 1 vasca (monitor de tiempo libre). Autónomo C. Valenciana: lanzadera Petreremprende, EPA (para entidades), ayudas al emprendimiento, SEPE estatal y Ayudas al Impulso Empresarial. Asociación sin región: 5 estatales (patrimonio 2% cultural dos veces, promoción de la lectura ×2, arqueología). **Decisión:** sin región, solo estatales (con región `NULL` salían municipales de Murcia o Galicia). **Hallazgos:** 944168 y 944661 son la misma convocatoria ("Extracto de la Orden…" y "Orden…") y la regla de la 4.6 no las agrupa; los premios de FP de Ceuta y Melilla salen como `España` porque los convoca el Estado. Parte 2 (cliente) pendiente |
| 2026-11-27 | 4 | **4.7 (opcional)** GraphQL de solo lectura. **search-service:** `app/graphql_api.py` con Strawberry 0.341.3, montado en `/graphql` (fuera de la spec OpenAPI): `searchGrants` (los mismos parámetros que `/grants/search`; `Region` y `BeneficiaryType` como enums sin tildes) y `grant(bdnsCode)` (`null` si no existe), sin mutaciones. Sin lógica propia: el cuerpo de `/grants/search` y del detalle pasa a `run_search` y `load_detail` (`app/routes/grants.py`), que usan las dos interfaces. Errores con `extensions.code = VALIDATION_ERROR`; como mucho 50 resultados, profundidad máxima 6 (el esquema no tiene ciclos), sin consultas por lotes. **Gateway:** `/api/graphql` en la tabla de rutas, sin sesión y con el límite general (100/min); nota en `/api/docs`. **GraphiQL sin CDN** (en unos 10 minutos, dentro del límite de 30): `client/public/graphiql/index.html` con GraphiQL 3.9 y React 18 de las dependencias de desarrollo del cliente, copiados a `dist/graphiql/vendor/` por un plugin de `vite.config.ts` (no se suben al repositorio); `GET /api/graphql` en el navegador redirige allí y `/graphiql` a `/graphiql/`. `docs/graphql.md`, README y lista de la demo (plan B). **Empates:** `search_chunks` ordena las puntuaciones iguales por código BDNS. +33 tests en search-service (106), +4 Vitest en el gateway (45) | **Criterio cumplido:** el test hace las 10 consultas de `search_eval.py` (con y sin `approximate`, más una agrupada) por REST y por GraphQL con los mismos datos falsos, y las respuestas son idénticas campo a campo; con datos reales, por el gateway (`scripts/compare_graphql.py`): las 10, con y sin `approximate`, y el detalle del primer resultado de cada una, **todo igual**. **Encontrado al comparar:** 935301 y 935302 (mismo texto) empatan a 0,7222 y Qdrant devolvía su orden cambiado de una llamada a otra; con el desempate por código el orden es siempre el mismo, y el top 5 de `search_eval.py` no cambia. En el navegador, GraphiQL carga solo desde `localhost:8080` (comprobado en las peticiones de red) y ejecuta la consulta de ejemplo con Ctrl+Intro. Comprobado el ejemplo de curl de `docs/graphql.md`. **Sin comprobar:** el ejemplo de PowerShell (PowerShell está bloqueado en esta sesión). El script de comparación hace unas 50 peticiones: lanzarlo dos veces seguidas supera el límite de 100/min (429), como debe |
| 2026-11-27 | 4 | **4.6** Convocatorias casi idénticas agrupadas. Migración `009_variant_key.sql`: columna generada `variant_key` (mismo órgano + mismo texto oficial de ≥ 200 caracteres + mismos 80 primeros caracteres del título normalizado) con índice; PostgreSQL la mantiene al día sin código en el worker (también al cargar los datos de demo). **search-service:** `/grants/search` pide a Qdrant el doble de resultados (máx. 100), deja el mejor de cada grupo (`search.collapse_variants`) y añade `variant_count`; `/grants/{bdns_code}` añade `variants`; `/internal/match` agrupa igual, así que una alerta informa de cada grupo una vez. **Cliente:** nota "y N más de la misma convocatoria" (singular "y 1 más…") en la tarjeta, como texto (la tarjeta sigue con un solo punto de tabulación), y en el detalle la sección "Más de la misma convocatoria" con un enlace a cada una, su estado y su plazo. +5 tests en search-service (73 en total; 1 de alertas), +4 Vitest (127, con la auditoría de axe de los dos estados nuevos) | **Antes de implementarlo se contaron tres reglas** (tabla en `docs/search-eval.md`): la del título normalizado no agrupa las 3 de Cantabria (sus títulos acaban distinto) y la de "mismo texto" junta dos líneas distintas de Canarias y haría bajar Q4 de 4/5 a 3/5; la elegida da **10 grupos, 29 convocatorias, 19 ocultas**. **Evaluación:** el top 5 de las 10 consultas de prueba es **idéntico** antes y después (`diff`); en "Quiero montar mi propio negocio" las 3 de Cantabria pasan a ser 1 con "y 2 más" y sube 937790 (Barlovento, nuevos autónomos) del 9.º al 7.º puesto. Migración probada antes en una transacción deshecha y aplicada al reconstruir search-service. **En el navegador**, por el gateway: con el teclado, título de la tarjeta → Intro → detalle con el foco en el `<h1>` → Tab hasta los enlaces de la sección (foco visible) → Intro abre otra de la serie, que enlaza a las dos restantes; 375 px sin desbordamiento; contraste de la nota 5,9:1 y de los enlaces 6,9:1. Alertas comprobadas en Docker con `/internal/match`: del grupo de Oviedo (3 abiertas) solo sale 940677. **Decisión:** si una convocatoria no tiene fecha, la sección no repite "Plazo: Sin fecha" junto a la etiqueta "Plazo sin fecha" |
| 2026-11-25 | 3 | **3.6 (opcional): reescritura de la consulta con el LLM, probada y descartada.** Implementada y con tests, pero **desactivada por defecto también con Ollama** (`QUERY_REWRITE=false`; `true` la activa para repetir la comparación). `common/llm/prompts.py`: prompt `REWRITE_SYSTEM` y `clean_rewrite` (rechaza huecos como "[provincia]" o "<ciudad>" y quita "España" si la persona no lo escribió); `provider.py`: `rewrite_query` y `provider_from_env(timeout=…)` para un cliente con tiempo máximo. `search-service/app/rewrite.py`: solo si el mejor resultado puntúa < 0,60, como mucho 3 s (1 s para conectar), pausa de 60 s tras un fallo, caché de 500 consultas y, ante cualquier error, la búsqueda original. `/grants/search`: parámetro `rewrite` y campo `rewritten_query` (OpenAPI). Las alertas, sin reescritura. `search_eval.py --no-rewrite`. +5 tests en el worker (151), +10 en search-service (69) | **No cumple el criterio de aceptación** (ninguna de las 10 consultas empeora y las de primera persona mejoran): solo se reescribe Q6, que **baja de 4/5 a 2/5**, porque entran 3 copias de la misma convocatoria de empresas de base tecnológica de Cantabria y desplazan a dos de autónomos; las otras 9, idénticas. "Quiero montar mi propio negocio", de unas 3/5 a 1/5. Mezclar las dos listas (RRF) deja Q6 en 3/5. Latencia añadida: 0,3–2,1 s (la búsqueda sola, ~0,06 s). **Conclusión: sube la puntuación pero no la relevancia.** Detalle en `docs/search-eval.md`. La regla 6, el cliente y la lista de la demo no se tocan. search-service reconstruido: comprobado en Docker que Q6 vuelve a su top 5 y que no se reescribe nada |
| 2026-11-25 | 4 | **Preparación de la 4.5:** `docs/demo-checklist.md` con la lista de la demo: antes del ensayo (exportación final de la 4.4b, ensayo desde un `git clone` limpio), la víspera (perfil `ollama`, `/api/health` y `last_ingest_ok_at`, `ollama ps`, cuenta de demo), 15 minutos antes (calentamiento del LLM en el log, ventana privada, zoom), búsquedas que funcionan, preguntas para el asistente, guion sugerido, plan B, vídeo de respaldo y entrega (hacer público el repositorio, comprobar que no hay secretos en el historial). **Ajuste a la 4.4a:** las flechas hacia "grants data" en el diagrama del README dicen "SQL / vectors" | Las preguntas del asistente se eligieron entre convocatorias que siguen abiertas el 15 dic y están en `demo/grants.json.gz` (las de `docs/assistant-eval.md` ya están cerradas) y se probaron por el gateway con `qwen3:8b`: 6 respuestas correctas frente al texto (comprobadas con SQL la edad que no aparece en 939400 y el importe de 935373), 4–16 s la respuesta completa. Comprobado que `.env` nunca se ha subido (`git log --all -- .env` vacío). Usuario de prueba borrado. El ensayo y el vídeo, el 12–13 dic |
| 2026-11-24 | 4 | **4.4a** Datos de demo. `ingestion-worker/worker/demo_data.py`: `--export` escribe `demo/grants.json.gz` con hasta 400 convocatorias (`--limit`) no anuladas y abiertas el día `--on` (o sin fecha de plazo): primero las 10 mejores de cada consulta de la demo (`DEMO_QUERIES`: los ejemplos de la portada y las consultas de `docs/search-eval.md`, buscadas en Qdrant como `/grants/search`), después las demás, antes las que tienen texto oficial y resumen IA. Guarda todas las columnas de `grants` (con `raw`, los textos y el resumen), pero no los vectores ni `text_hash`. `--load` aplica las migraciones, hace *upsert* por `bdns_code` con `text_hash` a NULL, recalcula los estados con la fecha de hoy y las indexa en Qdrant con `chunk_embed`, sin llamar a la BDNS ni al LLM; toma el mismo *advisory lock* que la ingesta y no escribe en `ingest_runs` (`last_ingest_ok_at` sigue contando solo las cargas reales). `docker-compose.yml`: `./demo` montado en el worker; `.gitattributes`: `*.gz binary`; `demo/README.md` y sección en el README. **Ajustes:** diagrama de arquitectura del README rehecho por columnas (navegador → gateway → servicios → datos → externos, comprobado en mermaid.live, sin cruces); el espacio de "Próximos plazos" en Mis ayudas, igual que el resto de secciones (48 px), y su captura rehecha. +5 tests en el worker (146) | **Exportación de prueba** (`--on 2026-12-15`): 400 convocatorias, 321 con resumen, **1,05 MB**, en 9 s. **Probado en una base de datos vacía:** PostgreSQL y Qdrant temporales en la red de Docker (borrados al acabar, sin tocar los reales) → `--load` aplica las 8 migraciones, carga las 400 e indexa 3.687 fragmentos en **3 min** en CPU; un search-service temporal sobre esos datos devuelve los mismos primeros resultados que con los datos completos para comedor, negocio, alquiler y música, "xqzwv" da "sin resultados claros", el detalle sale con su resumen y `last_ingest_ok_at` queda en `null`. **Decisión:** en el diagrama no se dibuja la llamada users-service → search-service (`/internal/match`), porque Mermaid saca entonces search-service de su columna; se explica en el texto bajo el diagrama, y grants-db y Qdrant van agrupados ("grants data") para que no se crucen las flechas. **Pendiente:** la exportación final el 12 dic (4.4b): `--export --on 2026-12-15`. El `demo/grants.json.gz` de hoy sirve de respaldo hasta entonces |
| 2026-11-24 | 4 | **4.3** `README.md` reescrito para arrancarlo desde un `git clone` limpio: funcionalidades con 6 capturas (`docs/screenshots/readme/`, 1280 px, Chrome *headless* por el protocolo de DevTools con datos reales y un usuario de prueba borrado al acabar), diagrama de arquitectura en Mermaid, tabla de servicios, requisitos (disco medido: unos 10 GB sin el LLM local y 22 GB con él), arranque con comandos de PowerShell (incluido un `JWT_SECRET` aleatorio y la espera a `/api/health`), qué pasa la primera vez (modelos, carga inicial de 2–3 h, `INGEST_INITIAL_DAYS=7` para probar antes), LLM y Ollama, tests de cada parte con sus comandos, fuentes de datos, aviso de que la IA no es asesoramiento legal, limitaciones conocidas, problemas frecuentes (el primero, no usar nunca `docker compose down -v`), índice de la documentación y nota de que se desarrolló con asistencia de Claude Code. **Ajuste a la 4.2:** "Avisarme de convocatorias nuevas como estas" ya no sale con "No hay resultados claros" (sí tras "Ver resultados aproximados"), +1 Vitest (123). Borrado `docs/screenshots/visual-base$1.png` (nada lo usaba) | Comprobados los 39 enlaces e imágenes locales del README y sus anclas, y los comandos `/api/health`, `worker.main --help` y `worker.summaries --help`. **Sin comprobar:** que GitHub dibuje bien el diagrama Mermaid (no se pudo renderizar en local); mirarlo tras el `push`. **Observación, no cambiada:** en Mis ayudas, "Próximos plazos" queda pegado a la lista de novedades, sin el espacio que tienen las demás secciones (se ve en la captura). La sección de datos de demo del README se añadirá en la 4.4a |
| 2026-11-24 | 4 | **4.2** Evaluación de la búsqueda y puntuación mínima. **search-service:** `/grants/search` con `SEARCH_MIN_SCORE` (0,47): si ni el mejor resultado llega, `results: []` y `approximate_available: true`; con `approximate=true` devuelve igualmente los resultados con `approximate: true`; la respuesta lleva también `min_score` (OpenAPI actualizado). **Cliente:** "No hay resultados claros para tu búsqueda" con "Ver resultados aproximados" (y "Buscar sin filtros" si los había); los aproximados llevan un aviso y la marca "Poco relevante" en cada tarjeta (con palabras, no solo color; contraste 7,5:1), el foco pasa al primero y `approximate=true` queda en la URL. **`search_eval.py --calibrate`:** mejor puntuación de cada consulta, 14 consultas cotidianas (los ejemplos de la portada y consultas cortas) y 4 consultas fuera de tema más. **Evaluación repetida** sobre los datos del 24 nov: tabla en `docs/search-eval.md`. +3 tests en search-service (60), +6 Vitest (122) | **P@5 de 80 % a 75 %** en las 8 consultas con datos (Hit@5 8/8); la búsqueda no ha cambiado desde el 18 nov, sí los datos (Q2 y Q8 reciben convocatorias nuevas que comparten palabras pero no finalidad). **El top 5 de las 10 consultas es idéntico antes y después del umbral** (`diff`). **Decisión:** el mínimo se aplica al **mejor** resultado, no a cada uno, porque los aciertos de Q6 (0,45) puntúan menos que algunas consultas sin sentido (0,50); **0,47 y no 0,55** porque "Quiero montar mi propio negocio", ejemplo de la portada, puntúa 0,498 con un primer resultado correcto. Atrapa 4 de 10 consultas fuera de tema; las otras 6 puntúan como las consultas reales cortas (limitación documentada). **Encontrado:** el comando de `search-eval.md` (`Get-Content -Raw … \| docker compose exec`) estropeaba las tildes en PowerShell 5.1 ("País Vasco" daba 422); corregido con `$OutputEncoding`. Probado por el gateway y en el navegador con el teclado y a 375 px. La carga de recuperación del 24 nov terminó bien (7 nuevas, 717 actualizadas, 50 resúmenes) sin reiniciar el worker |
| 2026-11-24 | 4 | **4.1** Auditoría de accesibilidad y Ruff. **axe-core** 4.14.1 (npm, dependencia de desarrollo del cliente, versión exacta). `client/tests/a11y.test.ts`: 10 tests que abren cada página de la app real (cabecera, menú y pie de `index.html` y rutas de `main.ts`) con una API falsa y fallan si axe encuentra una violación de WCAG 2.0/2.1/2.2 A/AA o de sus *best practices* en todo el documento (búsqueda vacía, con resultados y filtros, sin resultados y con el servicio caído; detalle sin sesión, con respuesta del asistente, anulada y no encontrada; Mis ayudas con datos y vacía; login y registro vacíos y con errores; 404), más un test de control que comprueba que axe detecta un campo sin etiqueta y una imagen sin `alt`. El contraste (jsdom no pinta la página) se comprobó en Chrome con axe-core servido por Vite desde `node_modules`, con datos reales. **Ruff** 0.17.6 en los `requirements-dev.txt` y `ruff.toml` en la raíz (E, F, I, UP, B; 120 caracteres; E501 ignorado porque `ruff format` ya limita el código y solo quedan textos de prompts; `Depends` de FastAPI permitido en B008): `ruff check --fix` (orden de imports, `datetime.UTC`) y `ruff format` en 19 archivos, más dos `zip()` corregidos a mano (`strict=True` y `itertools.pairwise`). Calendario de la fase 4 replanificado (4.1–4.4a esta semana; exportación de los datos de demo el 12 dic, ensayo y vídeo de respaldo el 12–13 dic). +11 Vitest (116 en el cliente) | **0 violaciones** en jsdom y en Chrome (contraste incluido: 0 por revisar, entre 11 y 119 textos comprobados por página); no ha hecho falta cambiar el cliente. Detalle y cómo repetirlo en `docs/frontend-review.md`. Tests: worker 141, search-service 57, users-service 70, gateway 41, cliente 116; `tsc` sin errores; `ruff check` y `ruff format --check` limpios; search-service y el worker reconstruidos y arrancando (calentamiento del LLM en 1,3 s). Usuario de prueba borrado. **Al reconstruir el worker se cortó la carga de recuperación** que acababa de empezar (queda `interrupted`, como está previsto) y la comprobación lanzó otra enseguida. Limitación: los tests de Node usan una base de datos falsa en memoria, no PostgreSQL |
| 2026-11-23 | 3 | **Ajuste a la 3.5, para la demo: modelo cargado y caliente.** `OLLAMA_KEEP_ALIVE` (`.env`, `1h` por defecto; `30m`, `-1` = nunca descargar, `0` = liberar la GPU tras cada petición): lo manda el adaptador de Ollama en cada petición y lo usa el contenedor `ollama` como valor por defecto (antes, `10m` fijo). Al arrancar, search-service calienta el LLM en segundo plano (`warm_up_llm` en `app/main.py`, `warm_up()` en el adaptador; no hace nada con Gemini, Claude o `none`): reintenta unos 2 minutos mientras Ollama arranca y nunca impide arrancar. README actualizado. +3 tests en el worker (141), +2 en search-service (57) | **Medido en Docker (RTX 4060), misma pregunta, la primera tras arrancar: de 19,6 s a 1,5 s.** Dos hallazgos al probarlo: (1) cargar el modelo con una petición vacía usaba el contexto por defecto de Ollama (40.960 tokens: 11 GB, 46 % en CPU) y la primera pregunta, con `num_ctx` 8192, lo volvía a cargar; el calentamiento usa el mismo `num_ctx`; (2) con el modelo ya cargado, la primera inferencia seguía tardando ~20 s, así que el calentamiento pide una respuesta de 1 token con el prompt del asistente. Queda en GPU 6,0 GB al 100 % durante 1 h. Usuarios de prueba borrados. **Ollama debe arrancar a la vez o antes** que search-service; si no, `docker compose restart search-service`. **Observación:** la carga de las 3:00 del 23 nov no consta en `ingest_runs` (última correcta: 22 nov, 17:53 UTC); la comprobación de recuperación la lanzará sola al cumplirse 24 h |
| 2026-11-23 | 3 | **3.5 (opcional)** Asistente "¿Cumplo los requisitos?" y **"Marcar todas como vistas"**. **search-service:** `POST /assistant/chat` (`app/routes/assistant.py`, `app/assistant.py`), publicado por el gateway como `/api/assistant/chat`, solo con sesión y con límite propio de 10 por minuto. Solo para convocatorias con `text_source` `extract` o `pdf` (409 `NO_TEXT` si no; 404 si no existe; 503 `ASSISTANT_UNAVAILABLE` sin LLM). RAG: la pregunta se embebe con el mismo modelo y Qdrant devuelve los 6 fragmentos más parecidos **de esa convocatoria** (filtro `grant_id`), siempre con el primero, que lleva la cabecera (título, ámbito, a quién va dirigida y plazo). Prompt en `common/llm/prompts.py`: solo los fragmentos, citarlos con [n], "La convocatoria no lo especifica." si ninguno responde, y nunca decir si la persona cumple los requisitos ni valorar sus datos; las reglas clave se repiten después de la pregunta. Qwen con `/no_think`. Con `stream=true` responde en NDJSON (`start` con los fragmentos, `source_url` y el aviso; `delta`; `done` o `error`); el adaptador de Ollama usa `"stream": true` y `StreamCleaner` quita el `</think>` suelto aunque llegue partido. **Cliente:** panel en el detalle (`src/views/assistant.ts`) con el campo de pregunta (validado, con aviso de no escribir datos personales), la respuesta a medida que se escribe en una región `aria-live="polite"` con `aria-busy="true"` mientras se escribe (se lee entera al final, no a trozos), el aviso "Orientación, no asesoramiento legal." con enlace a la convocatoria oficial y los fragmentos citados en un `<details>` plegado; sin sesión, "Entra para preguntar" (vuelve a la convocatoria). **Novedades:** `POST /alerts/matches/seen` y botón "Marcar todas como vistas" (con más de una; el foco pasa al título de la sección y se actualiza el contador). Tests: +9 search-service (55), +2 gateway (41), +1 users-service (70), +8 Vitest (105) | Evaluación con 3 convocatorias reales (dos con extracto, una con PDF) y 3 preguntas cada una, incluidas tres cuya respuesta no está en el texto y una que pide un veredicto: tres versiones en `docs/assistant-eval.md`. La primera acertó 5 de 9 (no vio una edad que estaba en el texto, negó un importe que tenía delante y respondió mal a la pregunta-trampa); la que queda, 9 de 9. Primer trozo de respuesta en 0,2–2,2 s y respuesta completa en 0,8–6,7 s con el modelo cargado (la primera pregunta tras arrancar Ollama, unos 10 s más). En el navegador, por el gateway: streaming real (el texto crece cada ~100 ms y la región se libera al final), todo con el teclado (login desde el panel → vuelve a la convocatoria → preguntar con Intro → abrir los fragmentos con Intro) y 375 px sin desbordamiento. Usuarios de prueba borrados. **Decisiones:** la pregunta del usuario va al LLM tal como la escribe (con Ollama no sale del equipo; el perfil del usuario nunca se envía) y el panel pide no escribir datos personales; Ollama debe estar arrancado (`docker compose --profile ollama up -d`): si no, el panel dice que no se ha podido responder. **Hashes de commit:** no había ninguno apuntado en PLAN.md ni en el resto del repositorio |
| 2026-11-23 | 3 | **3.3** Alertas. **search-service:** `POST /internal/match` (`app/routes/internal.py`): busca entre las convocatorias cargadas, o con su texto cambiado, después de `since` (migración `008_alert_times.sql`: `first_seen_at`, rellenada con la `fechaRecepcion` de la BDNS, e `indexed_at`, que pone `chunk_embed.py` al reindexar), sin cerradas ni anuladas, con los filtros de la alerta y puntuación mínima 0,55 (`MATCH_MIN_SCORE`). Umbral calibrado con `search_eval.py --calibrate` (nuevo modo), explicado en `docs/search-eval.md`. **users-service:** migración `002_alert_matches.sql` (`alerts.last_checked_at`, tabla `alert_matches`), job en `src/alerts-job.js` (comprobación al arrancar y cada 15 min de las alertas que tocan, *advisory lock* y marca en el proceso), rutas `PATCH /alerts/{id}`, `GET /alerts/matches`, `GET /alerts/matches/count`, `PATCH /alerts/matches/{id}` y `POST /alerts/check` ("Comprobar ahora"), con su OpenAPI. **Cliente:** en la búsqueda, "Avisarme de convocatorias nuevas como estas" (guarda la consulta, la comunidad y el solicitante como alerta semanal; no la duplica; sin sesión, al login y de vuelta a la búsqueda); en Mis ayudas, "Novedades de tus alertas" (enlace al detalle y "Marcar como vista", con el foco a la siguiente) y "Tus alertas" (frecuencia, quitar y "Comprobar ahora"); contador en la cabecera junto a "Mis ayudas", que forma parte del nombre del enlace ("Mis ayudas, 3 novedades"). Tests: +8 search-service (46), +11 users-service (69), +13 Vitest (97 en el cliente) | Probado de extremo a extremo por el gateway con un usuario de prueba (borrado al acabar, con sus alertas y coincidencias): alerta desde curl → "Comprobar ahora" → 20 convocatorias, repetirlo → 0 (sin duplicados); en el navegador, solo con el teclado: crear una alerta desde la búsqueda (el foco pasa a "Ver mis alertas"), 38 novedades tras "Comprobar ahora", marcar como vista (foco a la siguiente, contador de 20 a 19), cambiar la frecuencia con las flechas y quitar una alerta (se van sus 19 novedades). 375 y 320 px sin desbordamiento. **El job automático, comprobado en Docker:** con una alerta pendiente, 61 s después de reiniciar users-service escribe "Alerts: 1 checked" y la marca como comprobada. **Arreglado durante la prueba:** el contador no se actualizaba tras "Comprobar ahora" ni al quitar una alerta (con test). **Decisiones:** "nuevo" para una alerta = cargada por primera vez o con su texto indexado cambiado (p. ej. llega el extracto), no `updated_at`; la primera comprobación de una alerta mira los 7 días anteriores a crearla, para que tenga algo que enseñar; las coincidencias guardan copia del título y del plazo, como las guardadas; quitar una alerta borra sus novedades; no hay "marcar todas como vistas" ni deshacer al quitar una alerta |
| 2026-11-23 | 3 | **Ajuste: "Convocatoria no encontrada" con el servicio caído.** El gateway estaba bien: con search-service parado, reiniciándose, recreado a la vez que users-service o cortando la conexión sin responder, siempre responde **503 `SERVICE_UNAVAILABLE`** con el formato común, nunca 404 (+1 Vitest en el gateway, 39). El fallo era del cliente: `detail.ts` ponía el título "Convocatoria no encontrada" ante cualquier error, y eso es lo que se vio el 22 nov mientras search-service se recreaba. Ahora "no encontrada" solo sale con un 404 `NOT_FOUND` real (`isNotFound` en `api.ts`), y un código que no es un número se da por no encontrado sin llamar a la API. Con 502, 503, 504 o un error de red (`isUnavailable`), el mensaje es "El servicio no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.", también en la búsqueda y en Mis ayudas, todas con "Reintentar"; en el detalle, al reintentar, el foco pasa al título de la convocatoria. +5 Vitest (84 en el cliente), que fallan sin el arreglo | Reproducido en Docker: con search-service reiniciándose, el gateway da 503 durante unos 5 s. Con el arreglo, el detalle dice "No se ha podido cargar la convocatoria", el servicio no está disponible, y ofrece "Reintentar"; pulsado con el teclado cuando vuelve, carga la convocatoria con el foco en el `<h1>`. La búsqueda muestra el mismo mensaje. `/grants/1` (404 real) y `/grants/abc` siguen diciendo "Convocatoria no encontrada". **Nota:** al empezar la prueba el stack estaba parado y `docker compose restart search-service` arrancó solo ese servicio, que se reiniciaba en bucle al no encontrar `grants-db`; para reproducirlo hay que tener todo levantado |
| 2026-11-22 | 3 | **3.2** Resumen IA en la vista Detalle (`client/src/views/detail.ts`): sección "Resumen" antes de la finalidad y el extracto, con la etiqueta visible "Resumen generado por IA" junto al título (texto, no solo color; el icono es decorativo). Las cinco líneas se muestran como un `<dl>` (Qué es, Para quién, Cuánto, Plazo, Requisitos clave), en dos columnas y en una a menos de 480 px; un resumen con otra forma se muestra como texto. Nota debajo: "Generado automáticamente a partir del texto oficial con el modelo qwen3:8b el 22 nov 2026. Puede contener errores: comprueba siempre los datos en la convocatoria oficial." Sin resumen (sin texto, `needs_review` o pendiente) la sección no aparece. Todo el texto del resumen se escapa. +1 Vitest (79 en el cliente) | Probado por el gateway (`:8080`, imagen reconstruida) con datos reales: 936969 con resumen a 1280 y 375 px, sin desbordamiento; contraste: etiqueta 14,6:1, títulos de fila 12,5:1, texto 14,1:1 y nota 5,05:1 sobre el fondo azul claro. 941340 (`needs_review`), 935518 (pendiente) y 936074 (`fields`) sin resumen. Ninguna guía de Modern Web Guidance trata el etiquetado de contenido generado por IA; se sigue la de accesibilidad (pares etiqueta–valor en `<dl>`, información no solo por color). Una vez, justo al reconstruir el gateway, la primera carga de 936969 dio "Convocatoria no encontrada"; al recargar, bien, y no se ha repetido |
| 2026-11-22 | 3 | **Ajuste a la 3.1: respuestas sin etiquetas.** `clean_summary`: si a la respuesta le faltan etiquetas pero tiene exactamente cinco líneas, se asignan por orden (Qué es, Para quién, Cuánto, Plazo, Requisitos clave); con otro número de líneas sigue sin guardarse. La comprobación de cifras y fechas se aplica igual. README: cómo conseguir el modelo en otra máquina, en Docker o en Ollama instalado (`ollama pull qwen3:8b` o el GGUF de `Qwen/Qwen3-8B-GGUF` + `ollama cp`), y que nada lo descarga al arrancar. +2 tests (138 en el worker) | Reintentadas solo las 21 fallidas (comprobado que eran exactamente las pendientes): **20 guardadas** (19 a la primera, 940858 al reintentarla), 0 en `needs_review`. Queda 1 pendiente, 935518, porque el texto de su PDF sale con la codificación rota y el modelo contesta que no lo entiende; se reintentará cada noche (unos 4 s). Total: **1.888 con resumen, 4 en `needs_review`, 1 pendiente**. Las "cinco descargas fallidas" de Ollama eran un bucle de reintentos que lancé a mano antes de usar Hugging Face; ningún código del proyecto descarga el modelo |
| 2026-11-22 | 3 | **3.1** Adaptador LLM en `common/llm/` (lo usan el worker y, en la 3.5, search-service): `provider.py` (interfaz `summarize`/`answer`, `LLM_PROVIDER` = `ollama`, `gemini`, `anthropic` o `none`, y `LLM_MODEL`), `ollama.py` (REST `/api/chat`), `gemini.py` (REST `generateContent`), `anthropic.py` (SDK oficial) y `prompts.py` (prompt en español: solo el texto de la convocatoria, "no especificado" si falta un dato, 5 viñetas fijas; texto recortado a 16.000 caracteres avisando al modelo; respuesta validada y limpiada). `worker/summaries.py`: paso final de cada ingesta, solo `text_source` `extract` o `pdf`, sin anuladas, una vez por convocatoria (`ai_summary IS NULL`), como mucho `SUMMARY_LIMIT_PER_RUN` (50) por carga, abiertas primero; si el LLM no responde, se para y la ingesta termina igual en `ok`. Comando `python -m worker.summaries [--dry-run] [--limit N] [--code C]`. Servicio `ollama` (`ollama/ollama:0.40.17`) en docker-compose con perfil `ollama` y GPU NVIDIA; sin el perfil no arranca, para equipos sin GPU. README con las opciones. +22 tests (124 en el worker) | **Modelo:** `qwen3:8b` (Qwen3 8B Q4_K_M), del repositorio oficial `Qwen/Qwen3-8B-GGUF` de Hugging Face, porque desde esta red no se llega a los servidores de descarga de Ollama (Cloudflare R2); apuntado en `docs/architecture.md`. **GPU comprobada:** CUDA en el contenedor, `ollama ps` = `100% GPU`, 6,0 GB de VRAM. **Thinking:** con este GGUF `"think": false` no basta (el modelo escribía ~650 tokens de razonamiento en inglés y sin etiquetas, a 9 tokens/s); se añade el interruptor `/no_think` de Qwen3 y la limpieza quita `<think>…</think>` y un `</think>` suelto (con tests). **Medido:** 3,4–4,1 s por resumen (~47 tokens/s). 6 resúmenes en seco revisados contra el texto oficial: 5 bien a la primera; uno (Aspe) confundía beneficiarios con comercios adheridos, corregido con una regla en el prompt. **Comprobación de cifras antes de guardar** (`common/llm/facts.py`, migración `007_ai_summary_review.sql`): todo importe en € y toda fecha del resumen debe estar en el texto completo o en los campos de la BDNS que recibe el prompt (presupuesto, también redondeado, y plazo), normalizando formatos; si no, `ai_summary_status = 'needs_review'`, con el borrador y el motivo en `ai_summary_review`, y no se reintenta. +12 tests (136 en el worker). **Generación completa** (1.893 pendientes, solo `extract` y `pdf`, guardadas una a una): de 18:54 a 20:58, **7.470 s (2 h 4 min), 3,9 s por resumen**. Resultado: **1.868 guardados**, **4 en `needs_review`** (3 errores reales del modelo: fechas e importe que no están en el texto; 1 fecha partida por el encabezado de página del PDF), **21 fallidos** por formato (el modelo da las cinco líneas sin las etiquetas; siguen pendientes). Dos falsos positivos del comprobador (importes tras una línea de puntos) corregidos con un test y sus borradores guardados tras volver a comprobarlos. `SUMMARY_LIMIT_PER_RUN=50` en el `.env` local |
| 2026-11-21 | 2 | **2.8** Responsive, accesibilidad básica y prueba del flujo completo. **Flujo completo** por el gateway (`:8080`, imagen reconstruida), todo con el teclado: crear cuenta → buscar "estudiante universitario que quiere irse de Erasmus" → abrir el primer resultado (foco en el `<h1>`) → Guardar → Mis ayudas, donde aparece en "Próximos plazos" (6 días, "Menos de 7 días") y en Guardadas. **Arreglados:** (1) "Saltar al contenido" no hacía nada: el router interceptaba también los enlaces `#…` de la propia página; ahora mueve el foco al destino sin cambiar la URL (dejarlo al navegador lanzaría `popstate` y volvería a dibujar la página); (2) la casilla "Incluir las cerradas" medía 20×20 px y pasa a 24×24 (WCAG 2.5.8). +1 Vitest (78 en el cliente) | **Revisión:** búsqueda (con y sin filtros), detalle (abierta, anulada y sin fecha), Mis ayudas (con filtro), login, registro, 404 y "no encontrada", con y sin sesión, a 1280, 768, 375 y 320 px (WCAG 1.4.10) y con el texto al 200 % (1.4.4): sin desbordamiento horizontal ni contenido recortado (con los `<details>` abiertos), cabecera sin solapes a 320 px, un `<h1>` por página y encabezados en orden, todos los campos con etiqueta, ningún enlace o botón sin nombre, sin ids duplicados, contraste del texto ≥ 4,5:1 (≥ 3:1 en texto grande) y objetivos de 24 px o más. Las comprobaciones se hicieron con un script propio en el navegador, porque cargar axe-core desde una CDN en la página lo bloqueó el control de permisos. Usuario de prueba borrado. **Observación, no cambiada:** una consulta sin sentido ("xqzwv plutonio marciano") devuelve igualmente 10 resultados, porque la búsqueda semántica no tiene umbral de puntuación; el estado "No hemos encontrado convocatorias" solo sale si no hay ninguna. Los opcionales de la 2.8 (modo oscuro, `@layer utilities`, propiedades lógicas, `overflow: clip`, "Mostrar contraseña") siguen sin hacer |
| 2026-11-21 | 2 | **2.7** Vista **Mis ayudas** (`client/src/views/dashboard.ts`). Arriba, "Próximos plazos": las guardadas con plazo de hoy a 30 días, por fecha, con "Termina hoy / mañana / en N días" y la marca de texto "Menos de 7 días" (no solo color). Debajo, "Guardadas": una tarjeta por convocatoria con `title_snapshot` y `deadline_snapshot` (se ve aunque la convocatoria ya no exista; su enlace abre "Convocatoria no encontrada"), plazo vencido marcado, estado editable en un `<select>` (Interesada, Solicitando, Solicitada, Descartada) que guarda al cambiar con `PATCH /api/favorites/{id}` y vuelve al valor guardado si falla, y notas en un `<textarea>` que crece con el texto (`field-sizing: content`) con "Guardar notas" y aviso de "Cambios sin guardar". Filtro por estado con el número de cada uno, en la URL (`?estado=applying`, con `replaceState`). "Quitar" borra al momento y deja en su sitio un aviso con "Deshacer" (vuelve a guardarla con el mismo estado y notas). Estado vacío "Aún no has guardado ninguna convocatoria" con enlace a la búsqueda; error con "Reintentar". `api.ts`: `updateFavorite`, `restoreFavorite`. +12 Vitest (77 en el cliente) | Las partes de HTML y CSS se consultaron con Modern Web Guidance (`forms`, `accessibility`, `dynamic-sort`, `form-fields-automatically-fit-contents`). Probado con datos reales y un usuario de prueba (borrado al acabar) con 8 guardadas: hoy, mañana, en 4 y 8 días, una solicitada en 9 días (no sale arriba), sin fecha, una de enero, una vencida y una que no existe en grants-db. Con el teclado: cambiar el estado con flechas, escribir y guardar notas, Quitar → foco en Deshacer → Deshacer → foco en el título recuperado; filtro con flechas (el foco se queda en él) y recarga con `?estado=discarded`. 375 px sin desbordamiento; sin errores en la consola. **Decisiones:** las solicitadas y descartadas no salen en "Próximos plazos" (su plazo ya no importa); Deshacer en vez de una confirmación, y el foco pasa al botón Deshacer, que lleva el aviso como descripción; una tarjeta cuyo estado cambias no se oculta aunque deje de coincidir con el filtro, hasta que cambies el filtro (si no, desaparecería con el foco dentro); filtrar oculta las tarjetas con `hidden` en vez de rehacerlas, así no se pierden notas sin guardar; un único `role="status"` para todos los anuncios; con las flechas en un `<select>` cerrado cada paso manda un PATCH, y solo se usa la respuesta del último. Para verlo en `:8080` hay que reconstruir el gateway (`docker compose up --build gateway`) |
| 2026-11-21 | 2 | **Ajuste a la 2.6** (de la respuesta completa de Modern Web Guidance): `formatBudget` con `useGrouping: 'always'`, porque `es-ES` no pone el punto de millar en números de 4 cifras ("5000 €" → "5.000 €"); el mensaje de estado de "Guardar" (`statusMessenger`) se vacía a los 2 s y, si se repite el mismo mensaje seguido, se le añade un espacio de no separación, porque VoiceOver no vuelve a leer un texto idéntico. +3 Vitest (65 en el cliente) | Comprobado que sin el cambio el test del importe falla ("5000 €") |
| 2026-11-21 | 2 | **2.6** Vista **Detalle** (`client/src/views/detail.ts`): título, organismo, chip de estado y datos clave en un `<dl>` (plazo con `<time>` o `deadline_text`, inicio, presupuesto en euros con `Intl.NumberFormat`, ámbito y beneficiarios), finalidad, bases reguladoras con su enlace y el extracto oficial (en `<details>` si pasa de 1.200 caracteres; los hay de 85.000). Enlaces "Ver convocatoria oficial" y "Solicitar en la sede electrónica" (si hay `application_url` y no está anulada), en la misma pestaña y con "(sitio externo)" oculto. Botón "Guardar": sin sesión es un enlace a `/login?next=/grants/…`, que vuelve aquí; con sesión guarda o quita (título y plazo como copia), muestra "Guardada" y anuncia el resultado en un `role="status"` junto al botón. Aviso fijo de anulada tras el `<h1>`. Bloque de resumen IA preparado y oculto mientras `ai_summary` sea null. "Convocatoria no encontrada" (404 y código no numérico) y error con su `<h1>`. "Volver a los resultados" vuelve a la última búsqueda (guardada en `sessionStorage` por la vista de búsqueda). `api.ts`: `getGrant`, `listFavorites`, `saveFavorite`, `deleteFavorite`. +12 Vitest (62 en el cliente) | Las partes de HTML y CSS se consultaron con la skill Modern Web Guidance (desde la sesión de revisión, porque en esta no se carga). Probado con datos reales: abierta (942109, extracto de 13.574 palabras plegado), sin fecha (936011, plazo en texto), anulada (940328, aviso y sin enlace de solicitud) y 404. Con el teclado: Tab hasta "Guardar" → login → vuelve a la convocatoria con el foco en el `<h1>` → Guardar → "Guardada" (sigue al recargar) → quitar. 375 px sin desbordamiento. **Decisión:** pediste que el botón muestre "Guardada", y la guía dice que si el texto cambia no se use también `aria-pressed`; así que no lleva `aria-pressed` y su nombre accesible dice qué hace ("Guardada, pulsa para quitarla de Mis ayudas"). Mientras guarda usa `aria-disabled` (no `disabled`) para no perder el foco |
| 2026-11-21 | 2 | **2.5** Vista **Búsqueda** (`client/src/views/search.ts`): dentro de `<search>`, la caja de texto (2–500 caracteres, error en el campo si es más corta) y unos filtros plegables (`<details>`, abiertos si hay alguno activo): comunidad autónoma (o solo estatales), quién la solicita (los 4 tipos, sin `sin_especificar`), plazo abierto en una fecha e incluir las cerradas. La búsqueda va en la URL (`/?q=…&region=…`): Atrás, recargar y compartir funcionan, y los valores no válidos de una URL editada a mano se ignoran en vez de llegar a la API como 422. Resultados con las tarjetas de la base visual, número de resultados anunciado (`role="status"`), tarjetas de carga, estado vacío (con "Buscar sin filtros" si había filtros), error con "Reintentar" y "Mostrar más resultados" de 10 en 10 hasta 50 (el máximo de la API) sin recargar la vista, con el foco en el primer resultado nuevo. Sin búsqueda, cuatro ejemplos. `api.ts`: `searchGrants`; valores de los filtros en `src/filters.ts`. +10 Vitest (50 en el cliente) | Probado en el navegador con datos reales a través del gateway (`:8080`, imagen reconstruida): escribir y pulsar Intro → `/?q=…`, 10 resultados (Erasmus+ en los primeros puestos); filtro País Vasco → solo País Vasco y estatales; 375 px sin desbordamiento. Árbol de accesibilidad comprobado en Chrome: landmark `search`, `searchbox`, desplegables y casilla con su etiqueta, `DisclosureTriangle` "Filtros" y región `status`. **Decisiones:** los filtros se aplican al pulsar Buscar, no al cambiarlos (cambiar de página al elegir en un desplegable desorienta con teclado y lector de pantalla); el perfil del usuario todavía no rellena los filtros (sería la recomendación por perfil, opcional); sin paginación con desplazamiento porque la API no la tiene, solo `limit` |
| 2026-11-20 | 2 | **Revisión de la base visual con Modern Web Guidance** (skill del plugin de Google Chrome, en una sesión aparte; hallazgos y estado en `docs/frontend-review.md`). Aplicados todos los de prioridad alta y media y cuatro de baja: foco con `outline` + `outline-offset` (blanco en la cabecera; la tarjeta lo dibuja con `:has()`), página actual del menú con subrayado (A1, A5); `aria-invalid` siempre `true`/`false` y al mismo tiempo que `:user-invalid`, también en un campo obligatorio vaciado, anuncio del error al salir del campo en una región `aria-live` común a los 500 ms y "Error: " oculto en cada mensaje (A2, A3, A7); reducción de movimiento por componente (los spinners van más lentos en vez de pararse) y "Cargando…" como `<progress>` sin valor (C1, A6); `<h1>` antes del panel lateral en login y registro, `autocomplete="username"`, `:hover` sin los botones desactivados, y en la tarjeta el *hover* solo del enlace del título, `z-index` en los controles y acciones en `<footer>` (A4, F1, C2, L1); título antes que el estado en la tarjeta, `role="list"` en las listas sin viñetas, colores sueltos a tokens y ejemplo de `<search>` en `/componentes` para la 2.5. +5 Vitest (40 en el cliente) | Comprobado en Chrome por el protocolo de DevTools con `forced-colors: active` emulado (como DevTools > Rendering): foco visible en todo el recorrido con Tab (anillo del sistema), en la tarjeta y en la cabecera; página actual subrayada; el spinner mantiene el arco. Con teclas reales: escribir en "Nombre", borrarlo y salir → `aria-invalid="true"` y "Nombre: Escribe tu nombre." anunciado. `tsc` y `vite build` sin errores. Sin aplicar, apuntados como opcionales de la 2.8: modo oscuro, `@layer utilities`, propiedades lógicas, `overflow: clip` y "Mostrar contraseña" |
| 2026-11-20 | 2 | **Base visual del cliente** (antes de la 2.5). CSS sin librerías en capas (`@layer tokens, reset, base, components`): `src/styles/tokens.css` (paleta de la presentación, colores de estado `open`/`closed`/`unknown`/`cancelled`, escala tipográfica con `system-ui`, espaciado de 4 px, radios, sombras, anillo de foco), `base.css` (reset, tipografía, maquetación, *skip link*, View Transitions y `prefers-reduced-motion`) y `components.css` (cabecera azul marino con logo y menú, pie con la fuente de los datos, botones principal/secundario/pequeño/ocupado, campos con `:user-invalid`/`:user-valid` y `aria-invalid`, avisos, tarjeta de convocatoria, chip de estado, cargando con *skeleton*, vacío y error). `src/ui.ts`: HTML de chip, tarjeta, cargando, vacío y error, escapando siempre el texto, y fechas en español sin cambio de día por zona horaria. `src/forms.ts`: errores bajo cada campo en español, con `aria-invalid` y `aria-describedby`, y foco al primer campo mal. El router cambia de página con `document.startViewTransition` si el navegador lo admite y no hay `prefers-reduced-motion`. Login y registro en dos columnas desde 768 px. `/componentes` muestra todos los componentes, solo con `npm run dev` (no entra en la compilación). +7 Vitest (35 en el cliente) | Contraste AA comprobado con un script: texto 16,5:1, secundario 5,9:1 (5,4:1 sobre `#F3F5F8`), enlaces 6,9:1, chips de 5,7:1 a 7,1:1; borde de campos `#7D8899` (3,6:1), porque `#D5DBE3` (1,4:1) no cumple el 3:1 de WCAG 1.4.11, así que queda para separadores y tarjetas. Teclado: orden saltar al contenido → logo → menú → sesión → contenido → pie, con foco visible también en la cabecera oscura (anillo doble) y en los campos con error. 375 px sin desbordamiento. Capturas del antes y el después a 1280 y 375 px en `docs/screenshots/visual-base/` (las de 1280 con Chrome headless; las de 375 con el panel del navegador, porque Chrome headless no baja de unos 500 px de ancho) |
| 2026-11-20 | 2 | **Ajuste a la 2.4: el gateway sirve la SPA.** `gateway/Dockerfile` en dos etapas (compila `client/` y copia `dist` a `/app/public`, `CLIENT_DIR`); contexto de construcción = raíz del repositorio, con `gateway/Dockerfile.dockerignore` para mandar solo `gateway/` y `client/` (el `.dockerignore` de la raíz es el de los servicios Python). `src/spa.js` con `@fastify/static`; el manejador 404 devuelve `index.html` a los GET fuera de `/api` que no son un archivo. README con las dos formas de arrancar. Vite 8.3.8, TypeScript 7.0.2 y Vitest 5.1.1 son las versiones estables (`latest`); no hay beta ni rc. +10 Vitest (38 en el gateway) | Probado con `docker compose up --build`: `http://localhost:8080` abre la SPA; `/mis-ayudas` sin sesión → login; registro, salir y login vuelven a Mis ayudas; recargar `/mis-ayudas` con sesión funciona; `/api/nada` y `/assets/nope.js` dan el 404 en JSON; `/api/docs` sigue en 200. La imagen compila el cliente en el contenedor Alpine sin problemas (Vite 8 trae binarios para musl) |
| 2026-11-20 | 2 | **2.4** SPA base en `client/` (Vite 8, TypeScript 7, sin framework). `src/router.ts`: router con la History API (URLs reales, parámetros `:code`, enlaces sin recargar, botón Atrás, `aria-current`, título de la página; las páginas `auth` mandan a `/login?next=...`). `src/api.ts`: `fetch` al gateway en `/api`, con el JWT si hay sesión, `Content-Type` solo con cuerpo, errores como `ApiError` con su `code` y mensajes en español; un 401 con sesión la cierra. `src/session.ts`: token y usuario en `localStorage`, ignorando un token caducado (`exp`). `src/views/login.ts`: `/login` y `/registro` en un formulario (comprobación antes de llamar a la API, `?next` solo a rutas de la app). Rutas `/`, `/grants/:code` y `/mis-ayudas` provisionales (2.5–2.7); `/mis-ayudas` ya carga `GET /api/me`. Estilos base en `src/style.css`. 28 Vitest con jsdom | Probado en el navegador con `npm run dev` (Vite en :5173, que reenvía `/api` al gateway de Docker en :8080; `GATEWAY_URL` lo cambia): Mis ayudas sin sesión → login → Crear cuenta → vuelve a Mis ayudas con "Hola, nombre"; la sesión sigue al recargar; Salir; contraseña mala con el mensaje en español; vista a 375 px. `tsc` y `vite build` sin errores. **Decisiones:** sin framework (Lit no aportaba para 4 vistas); JWT en `localStorage` (con un *Bearer* no hay cookie `httpOnly`; el riesgo es el XSS, por eso todo texto de la API se escapa); el navegador solo aplica `minlength` a lo que se teclea, así que la longitud de la contraseña se comprueba también en código. **Pendiente de decidir:** cómo se sirve la SPA en la demo, porque `docker compose up` todavía no la levanta |
| 2026-11-20 | 2 | **2.3** Gateway: `@fastify/http-proxy` con una tabla de rutas públicas (`src/routes.js`), comprobación del JWT con `@fastify/jwt` y `X-User-Id` a partir del `sub` (`src/auth.js`; la cabecera del cliente se borra siempre), `@fastify/rate-limit` (100/min por IP, 10/min en `/api/auth`), errores con el formato común (`src/errors.js`) y `/api/docs` con `@fastify/swagger-ui` sobre una spec que junta las de los dos servicios (`src/openapi.js`). El gateway no arranca sin `JWT_SECRET`. +25 Vitest (28 en el gateway), con dos servicios falsos en puertos reales | Probado en Docker de principio a fin a través de `:8080`: registro, login, perfil, búsqueda, detalle, guardar, listar, borrar y alerta; 401 sin token, con token falso o con un `X-User-Id` inventado; 404 en `/api/internal/match` y 400 en `/api/grants/../internal/match`; 429 a partir de la 11.ª petición a `/api/auth` en el mismo minuto; 503 con users-service parado (tarda 5 s: lo que tarda en fallar el DNS de Docker). Swagger UI: 14 operaciones, 9 con candado. **Decisiones:** la spec agregada se construye en cada petición (los servicios añadirán rutas sin tocar el gateway); el `..` ya lo rechaza `@fastify/reply-from` y hay un test que lo comprueba con HTTP real. El límite va por IP y con Docker Desktop todas las peticiones pueden llegar con la misma, así que en la práctica es por equipo; no se activa `trustProxy` para que nadie pueda falsear la IP con `X-Forwarded-For`. `/api/assistant/chat` queda fuera hasta la 3.5 |
| 2026-11-20 | 2 | **2.2** users-service: `GET/PATCH /me`, `GET/POST /favorites`, `PATCH/DELETE /favorites/{id}`, `GET/POST /alerts` y `DELETE /alerts/{id}` (`src/routes/`, JSON Schema en `src/schemas/`, valores compartidos en `schemas/common.js`). El id del usuario sale de `X-User-Id` (`src/current-user.js`, 401 si falta). Las columnas `DATE` se leen como texto `YYYY-MM-DD` para que el día no cambie por la zona horaria. OpenAPI con las 8 rutas, sus errores y la cabecera. +38 Vitest (58 en users-service), con una base de datos falsa en memoria (`tests/fake-db.js`) | Probado en Docker con users-db: perfil, guardar (y 409 al repetir), cambiar estado y notas, alertas con filtros, borrar (204, y 404 desde otro usuario), 401 sin cabecera. **Decisiones:** valores de `age_range` y `language` (el plan no los fijaba); `sin_especificar` no se ofrece como tipo de beneficiario de un usuario; la copia del título y el plazo la manda el cliente (users-service no lee grants-db); sin límite de alertas por usuario. Fastify comprueba `minProperties` antes de quitar los campos desconocidos, así que los PATCH comprueban también en código que quede algún campo |
| 2026-11-20 | 2 | **2.1** users-service: `POST /auth/register` y `POST /auth/login` (`src/routes/auth.js`, JSON Schema en `src/schemas/auth.js`). bcrypt (12 rondas) y `@fastify/jwt` para firmar (`sub` = id, caducidad `JWT_EXPIRES_IN`). El registro crea usuario y perfil vacío en una sola sentencia SQL y devuelve ya el token. Formato de error común también en users-service (`src/errors.js`: 422 `VALIDATION_ERROR`, 404 `NOT_FOUND`, 500 `INTERNAL_ERROR` sin detalles). El servicio no arranca sin `JWT_SECRET`. +17 Vitest (20 en users-service) | Probado en Docker con users-db: registro 201, repetido 409, login con el email en mayúsculas 200, contraseña mala 401, datos inválidos 422; el hash empieza por `$2b$12$` y se crea la fila de `profiles`. bcrypt 6 trae binario para Alpine (musl): la imagen no compila nada. Login con email desconocido compara contra un hash falso, para que el tiempo de respuesta no revele qué emails existen. Sin límite de intentos aquí: lo pone el gateway en la 2.3. **También:** movidas a esta sección 3 filas de Progreso que el 18 nov se escribieron por error en la tabla de rutas de la sección 6 |
| 2026-11-18 | 1 | **1.9** Texto de los PDF de las convocatorias sin extracto. `worker/pdf_text.py`: elige el documento principal de `documentos` (primero "Documento/Texto … de la convocatoria en español/castellano", después otros textos de la convocatoria; nunca anexos ni solicitudes; solo `.pdf` de hasta 10 MB; como mucho 2 por convocatoria), lo descarga con `BdnsClient.document_text` (`/convocatorias/documentos`, 1 pet./s, reintentos, caché del **texto** extraído, no del PDF), saca el texto con pypdf sin OCR (primeras 20 páginas, como mucho 8.000 caracteres; si tiene menos de 200 letras se salta) y lo guarda en `pdf_text`. Migración `006_pdf_text.sql` (`pdf_text`, `pdf_checked_at`, para no volver a mirar cada noche las que no tienen texto). `chunk_embed.py`: cabecera + PDF con `text_source = 'pdf'` cuando no hay extracto; si el extracto llega después, gana y se reindexa. Cada ingesta rellena los PDF de las convocatorias nuevas; `python -m worker.pdf_text` para lo ya cargado (con el mismo *advisory lock*). `search_eval.py` busca también en `pdf_text`. +10 tests (102 en el worker) | Carga: 1.005 sin extracto → **939 con texto** (media 7.400 caracteres), 64 sin texto extraíble, 2 pendientes (corte de red y un HTTP 400 de la BDNS). 959 documentos descargados (casi siempre basta el primero), de 8:46 a 11:24 con el portátil suspendido una parte del tiempo. Qdrant: 14.741 fragmentos (+10.479). Fuentes: 742 `extract`, 939 `pdf`, 67 `fields`. **Evaluación: P@5 de 70 % a 80 %** en las 8 consultas con datos (Hit@5 8/8 en ambas); "montar un negocio" de 1/5 a 4/5 y alquiler jóvenes de 2/5 a 4/5; bajan festivales (5→4) y predoctoral (4→3). Tabla en `docs/search-eval.md`. Búsqueda en 0,04–0,1 s |
| 2026-11-18 | 1 | **Ajuste a la 1.5: después de una carga fallida, la comprobación espera 1 hora.** `runs.last_failure_at` (la última carga terminada, sin contar las `interrupted`) y `runs.failed_recently`; `catch_up_due` no lanza otra si la última falló hace menos de 1 h. +4 tests | Con la BDNS caída se reintenta cada hora y no cada 15 minutos. Las cortadas por un apagado (`interrupted`) no cuentan, para que la recuperación tras un reinicio no espere |
| 2026-11-18 | 1 | **Ajuste a la 1.5: comprobación de recuperación cada 15 minutos.** `main.py`: la recuperación de arranque pasa a ser una tarea de intervalo de APScheduler (`catch-up`, cada 15 min, la primera al arrancar, `max_instances=1`, `coalesce`, sin límite de retraso). Cada comprobación marca como `failed` las `running` huérfanas y, si no hay carga `ok` en 24 h, lanza una carga (con el mismo *advisory lock*). La tarea de las 3:00 se mantiene. `docs/architecture.md`: regla de región y de dónde sale `worker/data/local_bodies.json` y cómo regenerarlo. +4 tests (88 en el worker) | Motivo: la carga del 18 nov a las 3:00 no se hizo; con el portátil suspendido de 22:17 a 8:12, el temporizador de APScheduler se para con la máquina virtual de Docker y a las 8:20 aún no había empezado. Probado en Docker: la comprobación se ejecuta al arrancar y queda programada cada 15 min. Como la última carga correcta es del 17 nov a las 16:21, la próxima comprobación después de las 16:21 de hoy lanzará una carga sola. Si la BDNS no responde, se reintenta cada 15 min (casi todo sale de la caché) y cada intento queda como `failed` en `ingest_runs` |
| 2026-11-18 | 1 | **Ajuste a la 1.8: región de las convocatorias locales.** `worker/regions.py` (sale de `normalize.py`): `España` solo para el Estado; las demás que declaran `ES`/`TODO EL MUNDO` toman la comunidad del órgano (nombre de la comunidad, catálogo de entidades locales de la BDNS en `worker/data/local_bodies.json`, o el lugar al final del nombre de la universidad); si no, `NULL`. `region` admite `NULL` en `GrantRecord` y en la API (`SearchResult`, `GrantDetail`); cabecera de embeddings "Ámbito: no especificado". Tarea opcional 3.6 (reescritura de la consulta) añadida. Inquilino/propietario apuntado como limitación conocida. +19 tests (84 en el worker), +2 (36 en search-service) | `--from-db`: 88 convocatorias cambian y se reindexan (233 fragmentos); 85 toman comunidad y 3 quedan a `NULL` (2 de la Universidad de Alcalá, de Madrid y Guadalajara, y "El Molar", que está en dos provincias). Solo quedan 20 `España`, todas del Estado. Erasmus en el País Vasco: ya no salen las otras universidades; acierta 1 de 5 (programa estatal "Luisa de Medrano"), que es lo que permiten los datos. El catálogo se pidió una vez a la BDNS (con caché de 30 días) |
| 2026-11-18 | 1 | **1.8** `docs/search-eval.md`: 10 consultas en lenguaje natural (3 con filtro), cada una comprobada antes con SQL en grants-db, y juicio a mano del top 5. Script reproducible para la 4.2: `search-service/scripts/search_eval.py` (comprobación SQL + top 5, marcando los resultados que también encuentra el SQL) | Datos de la carga del 17 nov (1.748 convocatorias). **8 de 8 consultas con datos aciertan en el top 5; P@5 medio 70 %.** Las otras 2 no tienen datos relevantes (jóvenes agricultores, Erasmus en el País Vasco). **Hallazgos, pendientes de decidir:** (1) ~80 de las 108 convocatorias `España` son de ayuntamientos y universidades que declaran `ES`/`XXXX` en la BDNS y saltan el filtro de región; (2) las consultas en primera persona ("quiero montar mi negocio") puntúan peor; (3) las convocatorias solo con `fields` se encuentran peor, lo que apoya la 1.9; (4) la búsqueda no distingue inquilino de propietario. **La carga nocturna del 18 nov no se ha hecho** (a las 8:20 aún no había empezado): el portátil estuvo suspendido de 22:17 a 8:12 y, con la máquina virtual de Docker suspendida, el temporizador de APScheduler parece retrasarse lo que dura la suspensión |
| 2026-11-17 | 1 | **Carga de recuperación** (ajuste a la 1.5): migración `005_ingest_runs.sql`; `worker/runs.py` guarda cada carga (`running` → `ok`/`failed`, con convocatorias nuevas y actualizadas, y el error si falla). Al arrancar, el worker marca como `failed` las `running` antiguas (solo si nadie tiene el *advisory lock*) y, si no hay carga `ok` en 24 h, lanza una de recuperación como tarea de APScheduler sin disparador (en segundo plano). La ventana crece si el hueco supera 14 días (máx. 30). `save_grants` cuenta nuevas y actualizadas (`RETURNING xmax = 0`). `last_ingest_ok_at` en `/health` de search-service y en `/api/health`. +9 tests (65 en el worker), +1 Vitest | Probado en Docker: una fila `running` de hace 2 días pasa a `failed` (`interrupted`) y la recuperación empieza enseguida ("last 14 days"); `/api/health` responde 200 durante la carga, con `last_ingest_ok_at: null` hasta que termine. El worker no tiene `/health` (no es servicio REST, decidido en la 0.3); la fecha la da search-service, que es quien puede leer grants-db. Columna `error` añadida a `ingest_runs` además de las pedidas |
| 2026-11-17 | 1 | **1.7** search-service: `GET /grants/{bdns_code}` (modelo `GrantDetail`, `db.load_grant_detail`). OpenAPI revisado: `operationId` cortos (`search_grants`, `get_grant`, `health`), descripción del servicio y de cada etiqueta, todas las respuestas de error con el esquema común `ErrorResponse` (sin el `HTTPValidationError` de FastAPI) y un manejador de errores inesperados (500 `INTERNAL_ERROR`). `status` se calcula al leer, en SQL, a partir de `deadline`. +10 tests (34 en search-service) | Probado con datos reales: detalle completo, anulada con `status: cancelled`, 404 y 422 con el formato común, `/docs` en 200. El cálculo al leer ya hace falta: 31 convocatorias seguían como `open` en la tabla con el plazo vencido. **Problema detectado:** la carga del 17 nov a las 03:00 tampoco se hizo. Docker Desktop estaba cerrado, y al arrancar los contenedores el planificador empieza de cero y no recupera la carga perdida; `misfire_grace_time=None` solo ayuda si el contenedor sigue vivo mientras el equipo duerme |
| 2026-11-16 | 1 | **Ajuste a la 1.5:** el planificador usa `misfire_grace_time=None` (antes 3.600 s) con `coalesce=True`: una carga perdida se hace en cuanto el equipo vuelve a estar en marcha, y varias perdidas se juntan en una. Sección 7 actualizada (cargas perdidas y cuándo lanzar una a mano). +1 test (56 en el worker) | Motivo: no se había hecho ninguna carga nocturna. El 14 nov los contenedores estaban parados, y el 16 nov el portátil estuvo suspendido de 23:52 a 12:04, así que con 1 h de margen la carga se daba por perdida. Carga manual pendiente: antes de la 1.8 |
| 2026-11-15 | 1 | **Ajustes a la 1.6** (1–5 aceptados): estado `cancelled` (migración `004`, `is_cancelled()` en `normalize.py`, `--from-db` para volver a mapear lo cargado); la búsqueda excluye siempre las anuladas y, salvo `include_closed=true`, las cerradas; el modelo de embeddings pasa a un volumen de Docker `hf-cache` compartido por el worker y search-service (la caché de la BDNS sigue en `ingestion-worker/.cache/bdns`). Sección 6 actualizada. +8 tests (24 en search-service, 55 en el worker) | Estados recalculados: 532 open, 181 closed, 900 unknown, **3 cancelled** (las 3 "ANULADA"). El modelo se copió al volumen, sin volver a descargarlo. Ninguna caché ni modelo en git. **"Placas solares" comprobado con SQL:** solo hay 2 convocatorias de autoconsumo/renovables (Cataluña y Castilla y León) y salen 1.ª y 2.ª sin filtro de región; con `region=Comunidad Valenciana` no hay ninguna. Es falta de datos, no fallo de la búsqueda |
| 2026-11-15 | 1 | **1.6** search-service: `GET /grants/search?q=&region=&beneficiary=&deadline_after=&limit=` (`app/search.py`, `app/db.py`, `app/models.py`, `app/routes/grants.py`). Consulta → embedding (mismo modelo que el worker, cargado al arrancar) → Qdrant `query_points_groups` agrupando por `grant_id` (un resultado por convocatoria, con su mejor fragmento como `snippet`) → metadatos de grants-db. Errores con el formato común `{error: {code, message}}`. Lista `Region` compartida en `common/models.py`. +17 tests pytest (20 en search-service, 49 en el worker) | Filtros **inclusivos**: `region` incluye `España`; `beneficiary` incluye `sin_especificar`; `deadline_after` incluye las que no tienen fecha de plazo (900 de 1.616). Se añade `status` a cada resultado. Respuesta en 0,1–0,2 s. Imagen con torch de CPU; reutiliza el modelo descargado por el worker. `httpx2` en dev quita el aviso de Starlette. Pendiente para la 1.8: aparecen convocatorias "ANULADA" y la consulta de placas solares da resultados flojos |
| 2026-11-13 | 1 | **1.5** `ingestion-worker/worker/main.py`: una ejecución = descarga BDNS → `grants` → estados → Qdrant. Sin argumentos arranca APScheduler (`INGEST_CRON`, hora de Madrid, `max_instances=1`, `coalesce`); `--once [--days N]` hace una sola carga. Si `grants` está vacía usa `INGEST_INITIAL_DAYS` (30) y la lanza al arrancar; si no, `INGEST_UPDATE_DAYS` (14, nueva variable). Un *advisory lock* impide dos cargas a la vez. `bdns.py`: solo se vuelve a pedir tras 1 día el detalle de las **competitivas** sin extracto. +6 tests (48 en el worker) | **Primera carga real de 30 días:** 6.904 en la lista, 3.248 descartadas por título, 2.040 directas, **1.616 competitivas**, 0 fallos, 63 min (60 de BDNS + 4 de embeddings). 551 open, 165 closed, 900 unknown; 664 con `extract` y 952 con `fields`. 4.716 fragmentos en Qdrant. Próxima carga nocturna: 14 nov a las 3:00 |
| 2026-11-11 | 1 | **1.4** `ingestion-worker/worker/chunk_embed.py`: texto a embeber (cabecera + extracto, o cabecera + campos), troceado de 800/100 entre palabras, embeddings con `common/embeddings.py` (adaptador de `sentence-transformers`, lo reutilizará search-service) y colección `grant_chunks` en Qdrant con índices `grant_id`, `region`, `beneficiary_types` y `deadline`. Migración `003_text_source.sql` (`text_source`, `text_hash`): solo se reindexa si cambia el hash, borrando antes los puntos viejos. Tarea opcional 1.9 (PDF) añadida. +8 tests (42 en el worker), uno de reindexado cuando llega el extracto | Carga real: **344 convocatorias → 549 fragmentos** de 768 dimensiones en 1 min; segunda pasada: 0 reindexadas en 8 s. 307 con `fields` y 37 con `extract`. Imagen del worker con torch de CPU: 2,1 GB; el modelo (~1,1 GB) se guarda en `ingestion-worker/.cache/`. Búsquedas de prueba razonables. Para la 1.6: agrupar los fragmentos por convocatoria, porque una puede salir varias veces |
| 2026-11-11 | 1 | **1.3** `ingestion-worker/worker/normalize.py`: detalle BDNS → `GrantRecord` (modelo Pydantic en `common/models.py`), región NUTS → comunidad o `España`, beneficiarios → 5 valores fijos, HTML del extracto → texto, `status` según `deadline`; upsert por `bdns_code` sin tocar `ai_summary*` y `refresh_statuses()`. Comando `python -m worker.normalize --days 7`. +21 tests pytest (34 en el worker) | Carga real de 7 días: **344 convocatorias** en grants-db (143 open, 5 closed, 196 unknown). Repetir la carga no duplica filas y conserva `ai_summary`. **Hallazgo:** solo el 11–22 % trae extracto, porque la BDNS lo añade días después; `bdns.py` vuelve a pedir el detalle sin extracto tras 1 día. Beneficiarios: `persona_fisica`, `asociacion`, `pyme_autonomo`, `gran_empresa`, `sin_especificar` (la BDNS junta pyme y autónomo) |
| 2026-11-09 | 1 | **1.2** `ingestion-worker/worker/bdns.py`: lista paginada, prefiltro por título, detalle y filtro por `tipoConvocatoria`; 1 pet./s, reintentos con *backoff* (2 s, 4 s) en 429/5xx y caché en disco (`ingestion-worker/.cache/`, montada en el contenedor). Migración `002_deadline_status.sql` aplicada. 13 tests pytest con *fixtures* reales | Prueba real de 7 días: 1.701 en la lista, 826 descartadas por título, 875 detalles, **381 competitivas**, 0 fallos, 14,5 min. Muestra de 40 descartadas por título: 1 era competitiva (≈2,5 %, se pierden unas 20 de 400; aceptable). Estimación para 30 días: ~3.700 detalles, ~1 h |
| 2026-11-09 | 1 | **Decisiones tras la 1.1** (A–D) | A: solo concurrencia competitiva, prefiltro por título, 30 días (7 en desarrollo), 1 pet./s y caché. B: migración 002 con `deadline_text` y `status`. C: `full_text` = extracto de `anuncios[].texto`; BOE (3.4) pasa a opcional. D: `region` = comunidad autónoma o `España`, y el filtro por región incluye `España`. `max_amount_eur` siempre NULL |
| 2026-11-09 | 1 | **1.1** API de la BDNS revisada con su spec OpenAPI real y llamadas de prueba; documentado en `docs/architecture.md` (endpoints, parámetros, mapeo a `grants`). 3 respuestas reales guardadas como *fixtures* en `ingestion-worker/tests/fixtures/` | Fechas de búsqueda en `DD/MM/YYYY` (ISO da 400). `abierto` = "solicitable indefinidamente", no "abierta". ~1.400 registros/semana, ~84 % concesiones directas. Plazo a menudo solo como texto. Decisiones A–D pendientes antes de la 1.2 |
| 2026-11-08 | 0 | **0.4** `users-service/migrations/001_init.sql` y `grants-db/migrations/001_init.sql` (esquemas de la sección 5). Ejecutor de migraciones propio: `users-service/src/migrate.js` (Node) y `common/migrate.py` (Python, lo llaman search-service e ingestion-worker al arrancar). Tests: +2 Vitest, +3 pytest | Cada `.sql` se aplica una sola vez, en orden y dentro de una transacción; quedan registrados en `schema_migrations`. Un *advisory lock* evita que search-service y el worker migren a la vez. No se usa `docker-entrypoint-initdb.d` porque solo se ejecuta con el volumen vacío y no aplicaría futuras `002_*.sql`. Añadido índice `alerts_user_id_idx` |
| 2026-11-08 | 0 | **0.3** `/health` en users-service (comprueba users-db) y search-service (comprueba grants-db y Qdrant); `/api/health` en el gateway agrega ambos (200 si todo `ok`, 503 si algo falla). Specs OpenAPI con `@fastify/swagger` (`/openapi.json`, `/api/openapi.json`) y FastAPI. Tests: 3 Vitest por servicio Node + 3 pytest | Cada app Fastify se separa en `app.js` (`buildApp`, para `inject()`) e `index.js` (arranque). El ingestion-worker no tiene `/health`: no es un servicio REST. Timeout del gateway 5 s porque el DNS de Docker tarda ~4 s en fallar si un contenedor está parado |
| 2026-11-06 | 0 | **0.2** `docker-compose.yml` con 7 contenedores (gateway, users-service, search-service, ingestion-worker, users-db, grants-db, qdrant), Dockerfiles y puntos de entrada mínimos (Fastify 5, FastAPI) | Solo el gateway publica puerto (8080). Postgres y Qdrant con healthcheck; los servicios esperan a que estén *healthy*. Imágenes: `node:24-alpine`, `python:3.12-slim`, `postgres:16-alpine`, `qdrant/qdrant:v1.20.0`. Los servicios Python se construyen desde la raíz para poder copiar `common/`. Rutas `/health` en la 0.3 |
| 2026-11-06 | 0 | **0.1** Repositorio git local en `main`, `.gitignore`, `.gitattributes`, `.env.example`, `CLAUDE.md`, `README.md` y estructura de carpetas de la sección 4 (con `.gitkeep`) | Remoto privado: `github.com/MikelOyarzabal/grantlens`, `main` subido. `.gitattributes` fuerza LF para que scripts y SQL funcionen dentro de Docker desde Windows |
| 2026-11-04 | — | Reunión con el profesor | Único cambio pedido: **Express → Fastify** en gateway y users-service. Aplicado en este plan |
| 2026-11-02 | — | Plan creado | Diseño aprobado en la 1.ª entrega |
