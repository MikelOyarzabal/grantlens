# GrantLens architecture

> Since 1 Dec 2026 all the code is under `src/`: file paths in this document are relative to `src/`, and the commands are run from `src/`.

The overall design (services, databases, rules) is in [PLAN.md](../PLAN.md), sections 2–6.
This document records technical findings that the plan could not know in advance.

## External data: BDNS API

Verified on **2026-11-09** (task 1.1) with real calls.

### Where the documentation is

- Human-readable Swagger UI: <https://www.infosubvenciones.es/bdnstrans/doc/swagger>
  (an Angular app, so it cannot be read with plain `curl`).
- Machine-readable OpenAPI 3.0 spec, which the Swagger UI loads:
  <https://www.infosubvenciones.es/bdnstrans/estaticos/doc/snpsap-api.json>
  (title "API de SNPSAP", version 1.1.0, 52 operations).
- Base URL: `https://www.infosubvenciones.es/bdnstrans/api` (matches `BDNS_BASE_URL`).
- No API key. Responses are JSON in UTF-8.

### Endpoints GrantLens uses

| Purpose | Request | Notes |
| --- | --- | --- |
| List grants by date | `GET /convocatorias/busqueda?vpd=GE&fechaDesde=DD/MM/YYYY&fechaHasta=DD/MM/YYYY&page=0&pageSize=1000&order=numeroConvocatoria&direccion=desc` | Paginated list with short fields only |
| Grant detail | `GET /convocatorias?vpd=GE&numConv={bdns_code}` | Full record. **HTTP 204 with an empty body** if the code does not exist |
| Beneficiary types (catalog) | `GET /beneficiarios?vpd=GE` | 5 fixed values, see below |
| Regions (catalog) | `GET /regiones?vpd=GE` | NUTS tree for all of the EU; slow (~7 s), call once |
| A grant's document (task 1.9) | `GET /convocatorias/documentos?idDocumento={documentos[].id}` | The file itself (`application/octet-stream`; PDF in ~94 % of cases, some `.docx`). Detail `documentos[]` gives `id`, `descripcion` ("Documento de la convocatoria en español", "Anexo I"...), `nombreFic` and `long` (bytes; median 300 KB, up to 20 MB). Only the text is cached, see `worker/pdf_text.py` |
| Local bodies (catalog) | `GET /organos/agrupacion?vpd=GE&idAdmon=L` | Tree province → local bodies. Saved as `worker/data/local_bodies.json` (see "Region mapping" below) |

Endpoints we do **not** need: `/convocatorias/ultimas` (same as search without filters),
`/convocatorias/pdf` ("la convocatoria en formato pdf" by portal id; not tried, the documents above are the call's own files), `/concesiones/*`
(awarded grants, not open calls), `/suscripciones/*` (BDNS's own e-mail alerts, needs an account).

### Search parameters (`/convocatorias/busqueda`)

| Parameter | Format | Verified behaviour |
| --- | --- | --- |
| `vpd` | string | Portal id. `GE` = general portal. Optional, but results are the same with it |
| `fechaDesde`, `fechaHasta` | **`DD/MM/YYYY`** | Filters on `fechaRecepcion`. The spec says `format: date`, but ISO `2026-11-01` returns **HTTP 400** `ERR_VALIDACION` |
| `page` | integer | **0-based** |
| `pageSize` | integer | 1000 works (≈400 KB per page, <1 s) |
| `order`, `direccion` | enum | e.g. `numeroConvocatoria` + `desc` |
| `descripcion`, `regiones`, `tiposBeneficiario`, `finalidad`, ... | | Server-side filters; not needed because we filter ourselves |

List response (Spring `Page`): `content[]`, `totalElements`, `totalPages`, `first`, `last`,
`pageable.pageNumber`. Each item has `numeroConvocatoria` (BDNS code), `descripcion` (title),
`descripcionLeng` (title in a co-official language), `fechaRecepcion` (ISO date), `nivel1..3`
(issuing body hierarchy), `mrr`, `codigoInvente`.

### Detail fields and how they map to the `grants` table

| `grants` column | BDNS detail field | Notes |
| --- | --- | --- |
| `bdns_code` | `codigoBDNS` | |
| `title` | `descripcion` | |
| `issuing_body` | `organo.nivel3` (fallback `nivel2`) | `nivel1` is `ESTADO`, `AUTONOMICA`, `LOCAL` or `OTROS` |
| `region` | `regiones[].descripcion` | Strings like `ES21 - PAÍS VASCO` or `ES243 - Zaragoza` (NUTS code + name, any level), possibly several. See "Region mapping" below |
| `beneficiary_types` | `tiposBeneficiarios[].descripcion` | One of the 5 catalog values below |
| `budget_eur` | `presupuestoTotal` | |
| `max_amount_eur` | — | **Not in the API.** Only in the PDF or the extract text |
| `open_date` | `fechaInicioSolicitud` | ISO date or `null` |
| `deadline` | `fechaFinSolicitud` | ISO date or `null` (often null, see finding 2) |
| `source_url` | built: `https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/{bdns_code}` | Route confirmed in the portal's front-end |
| `full_text` | `anuncios[].texto` | HTML of the official extract (`Primero. Beneficiarios...`), 4–10 KB. Strip tags |
| `boe_id` | `anuncios[].cve` | Usually null; `anuncios[].desDiarioOficial` names the bulletin (BOE, BOR, BOP...) |
| `raw` | whole detail response | |

Other useful fields: `tipoConvocatoria`, `textInicio` / `textFin` (free-text application period),
`abierto`, `sedeElectronica` (where to apply), `urlBasesReguladoras`, `descripcionFinalidad`
(policy area, e.g. `Cultura`), `anuncios[].url` and `anuncios[].datPublicacion`.

Beneficiary type catalog (`/beneficiarios`):

| id | BDNS value | Who it is in GrantLens terms | Stored as (task 1.3) |
| --- | --- | --- | --- |
| 1 | PERSONAS FÍSICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA | individuals, students | `persona_fisica` |
| 2 | PERSONAS JURÍDICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA | associations, foundations, non-profits | `asociacion` |
| 3 | PYME Y PERSONAS FÍSICAS QUE DESARROLLAN ACTIVIDAD ECONÓMICA | SMEs and self-employed | `pyme_autonomo` |
| 4 | GRAN EMPRESA | large companies | `gran_empresa` |
| 5 | SIN INFORMACION ESPECIFICA | not specified | `sin_especificar` |

The BDNS puts SMEs and the self-employed in one category, so `profiles.beneficiary_type` uses the
first four of these values (the plan's examples listed `pyme` and `autonomo` separately);
`sin_especificar` is not offered to a user, but a search for any type also returns it.

Region mapping (task 1.3, changed on 2026-11-18; now in `worker/regions.py`):

1. **From the NUTS codes.** The first four characters of the NUTS code give the community
   (`ES212 - Gipuzkoa` → `ES21` → País Vasco). `ES3` and `ES7` are NUTS 1 codes with a single
   community (Madrid, Canarias). If all the codes point to one community, that is the region.
2. **`España` only for the State.** If the codes don't give one community (`ES - ESPAÑA`,
   `ES2 - NORESTE`, `XXXX - TODO EL MUNDO`, several communities, no region), the region is
   `España` only when `organo.nivel1` is `ESTADO`. *Changed on 2026-11-29:* a State grant that names
   specific communities instead of `ES` or `TODO EL MUNDO` gets that community if there is one (also
   with a code outside Europe, `XXX`), and `NULL` if there are several, because `region` holds one
   value (936166, vocational training awards of Ceuta and Melilla; 935165). See `regions.state_region`.
3. **Otherwise, from the issuing body:**
   - `AUTONOMICA`: `nivel2` is the community's name (`REGIÓN DE MURCIA`).
   - `LOCAL`: `nivel2` is the town or provincial council (`CABRA`, `DIPUTACIÓN PROV. DE TOLEDO`),
     looked up in the catalog of local bodies below.
   - `OTROS` (universities and others), and `LOCAL` names not in the catalog: the place at the end
     of the name, after the last `DE`/`DEL`/`D'` (`UNIVERSIDAD DE ALICANTE` → Alicante → Comunidad
     Valenciana).
4. **If none of this works, `NULL`.** The grant then only shows up in searches without a region filter.

Why: in the 1.8 evaluation, about 80 of the 108 `España` grants were local calls of town councils
and universities that give `ES - ESPAÑA` or `TODO EL MUNDO` in the BDNS, so they passed every
region filter. See `docs/search-eval.md`, finding 1.

**Catalog of local bodies: `ingestion-worker/worker/data/local_bodies.json`**

- **Source:** `GET https://www.infosubvenciones.es/bdnstrans/api/organos/agrupacion?vpd=GE&idAdmon=L`
  (in the BDNS spec, "agrupación de los órganos ... en forma de árbol").
  - It returns a list of the 50 provinces. Each has `id` = INE province code (`"14"` = Córdoba)
    and `descripcion` (`"ALACANT / ALICANTE"`), and its `children` are the local bodies that
    publish grants. Each body has `id` = INE municipality code (`"140139"`) and `descripcion`
    (`"CABRA"`).
  - About 3,000 bodies; one call, < 1 s, 140 KB.
- **What is saved:**
  - `provinces`: each province name and alias, in upper case without accents, with its code.
  - `bodies`: each body name with the first two digits of its id (the province code).
  - A name that appears in two provinces (`MIERES`, `CIEZA`, `MOLAR, EL`) is left out, because
    it cannot be placed. The code maps the province code to its community (`PROVINCE_COMMUNITY`).
- **Why a file in the repository:** the region of each grant is decided while normalizing, without
  calling the BDNS, and `--from-db` can re-map everything offline. The catalog almost never changes.
- **How to regenerate it:** one request, through the same client as the ingestion (1 request per
  second, on-disk cache of 30 days in `.cache/bdns/organos-local.json`). Then re-map what is
  already loaded:

  ```powershell
  docker compose exec ingestion-worker python -m worker.regions --update-catalog
  docker compose exec ingestion-worker python -m worker.normalize --from-db
  docker compose exec ingestion-worker python -m worker.chunk_embed
  ```

  Inside the container, the file is written to the image, not to the repository. To update the
  repository's copy, run the first command from `ingestion-worker/` with the local virtual
  environment (`$env:PYTHONPATH = ".;.."; .\.venv\Scripts\python -m worker.regions --update-catalog`)
  and rebuild the image.

### Findings that affect the plan

1. **Most records are not open calls.** In a 25-record sample of one week, 21 were
   *concesión directa* (a grant given directly to a named entity, such as `SN a la Escuela
   Taurina...` or agreements, `CONVENIO...`) and only 4 were *concurrencia competitiva*
   (calls anyone eligible can apply to). Direct grants are useless to a GrantLens user.
   The list endpoint does not return `tipoConvocatoria`, so it is only known after the detail call.
2. **`fechaFinSolicitud` is often null.** In the sample only 13/25 had it. Competitive calls
   usually express the deadline as text relative to publication: `textFin` =
   `"15 días naturales a contar desde el día siguiente a la publicación..."`.
3. **`abierto` does not mean "open now".** The spec defines it as "¿Se puede solicitar
   indefinidamente?" (can be applied for indefinitely). It was `false` in all 25 samples.
   This explains the plan's warning: open/closed must be computed from the dates.
4. **Volume.** About **1,400 records per week** (1,372 for 1–8 Nov 2026), so 60 days ≈ 12,000
   records, i.e. ≈ 12,000 detail calls. Roughly 16 % are competitive calls (≈ 2,000).
5. **Fair-use warning.** Every detail response includes a legal notice that the administration
   may restrict API access in case of "manifiesto abuso del servicio". Ingestion must be slow
   (≤ 1 request/second for details) and cache every response on disk.
6. **Full text is in the BDNS itself.** The `anuncios[].texto` field holds the official extract
   (beneficiaries, purpose, amount, deadline), which is exactly what embeddings and the LLM summary
   need. The BOE enrichment (task 3.4) is therefore less necessary than the plan assumed.

7. **Most competitive calls have no extract text** (found in task 1.3). Of the 382 competitive
   calls received 2–9 Nov 2026, only **84 (22 %)** have `anuncios[].texto`; the other 298 have
   their text only in the attached PDF (`documentos`). Without an extract, the only text
   available is the title plus the structured fields (purpose, beneficiaries, issuing body,
   regulatory bases, `textInicio` / `textFin`).
   The extract is **added days later**, once the bulletin publishes it: it was present in 2 % of
   the calls fetched 0–2 days after reception, 17 % at 3–5 days and 42 % at 6 or more days.
   So the client fetches a cached detail again if it has no extract and is more than one day
   old (`DETAIL_WITHOUT_EXTRACT_TTL` in `worker/bdns.py`).

### Decisions (agreed 2026-11-09)

- **A. What to ingest:** only *concurrencia competitiva* calls, from the last 30 days
  (`INGEST_INITIAL_DAYS=30`; 7 days while developing). At most 1 request/second, and every
  response is cached on disk.
  - The search endpoint has **no filter by call type** (checked in the spec: the only related
    parameter, `instrumentos`, is the aid instrument, and direct and competitive grants share
    the same one, `SUBVENCIÓN Y ENTREGA DINERARIA SIN CONTRAPRESTACIÓN`).
  - To save detail calls, a **title prefilter** skips obvious direct grants: titles starting with
    `CONVENIO`, `SN `, `S.N.` or `ADENDA`, or containing `NOMINATIVA`, `CONCESION DIRECTA` or
    `SUBVENCION DIRECTA` (compared without accents). On 1–8 Nov 2026 it skipped 505 of 1,000
    list entries and kept all 4 competitive calls of the sample.
  - The final filter is `tipoConvocatoria` starting with `Concurrencia`, read from the detail.
- **B. Deadline:** migration `002` adds `deadline_text` (BDNS `textFin` when there is no date)
  and `status` (`open` / `closed` / `unknown`), computed from `deadline` on every ingestion run.
  Turning the text into a date is optional future work.
- **C. Full text:** `anuncios[].texto` without HTML goes to `full_text`; it is what gets chunked
  for the embeddings. BOE enrichment (task 3.4) is now optional.
- **D. Region:** one autonomous community or `España` (national, several communities, or none),
  derived from the NUTS code. Filtering by a region must also return the `España` grants.
  The original NUTS strings stay in `raw`.
  *Changed on 2026-11-18:* `España` only for grants of the State; local ones get the community
  of their issuing body, or `NULL` (see "Region mapping" above).
- `max_amount_eur` stays NULL; the UI shows `budget_eur`.

## LLM for the AI summaries (task 3.1, 2026-11-22)

Adapter in `common/llm/` (shared by ingestion-worker and search-service): `provider.py` (interface,
`LLM_PROVIDER`/`LLM_MODEL`), `ollama.py`, `gemini.py`, `anthropic.py` and `prompts.py`. The
summaries are written by the ingestion worker (`worker/summaries.py`), once per grant.

### Local model

- **Model:** Qwen3 8B, quantized to 4 bits (Q4_K_M, 8.19B parameters, 5.0 GB file, 40K context).
  In Ollama it is used as `qwen3:8b` with an 8K context (`num_ctx`): 6.0 GB in the GPU, all of it
  on an RTX 4060 Laptop (8 GB; ~6.9 GB free with Windows running). `qwen3.5:9b` (6.6–7.6 GB)
  would not fit whole with its context.
- **Where it comes from:** the official Qwen organization on Hugging Face,
  <https://huggingface.co/Qwen/Qwen3-8B-GGUF>, file `Qwen3-8B-Q4_K_M.gguf`, pulled with
  `ollama pull hf.co/Qwen/Qwen3-8B-GGUF:Q4_K_M` and copied as `qwen3:8b`
  (`ollama cp`). The Ollama library has the same model (`ollama pull qwen3:8b`, Q4_K_M), but on
  2026-11-22 its download servers (Cloudflare R2) could not be reached from this network.
- **Runtime:** container `ollama/ollama:0.40.17` (compose profile `ollama`) with the NVIDIA GPU
  through Docker Desktop + WSL 2; the log shows `library=CUDA … RTX 4060 Laptop GPU` and
  `ollama ps` shows `100% GPU`.
- **Thinking off:** Qwen3 reasons before answering by default. The adapter sends
  `"think": false` (Ollama `/api/chat`) **and** Qwen3's own switch `/no_think` at the end of the
  user message: with the Hugging Face GGUF, `"think": false` alone is ignored and the model writes
  ~650 tokens of reasoning, in English and without `<think>` tags, into the answer. With both, the
  answer is ~100–170 tokens and starts at most with a stray `</think>`, which
  `prompts.clean_summary` removes (it also removes whole `<think>…</think>` blocks).
- **Fact check before saving** (`common/llm/facts.py`): every amount in euros and every date in a
  summary must also be in the grant's whole text (not the cut one) or in the BDNS fields the
  prompt gives (budget, also rounded as the prompt shows it, and deadline). Formats are
  normalized ("2.000 €" = "2000 euros", "22/11/2026" = "22 de noviembre de 2026"; month names in
  Spanish, Catalan and Galician). If something is missing, the summary is not saved:
  `ai_summary_status = 'needs_review'` and the rejected summary with the reason go to
  `ai_summary_review` (migration `007_ai_summary_review.sql`), and the grant is not tried again.
  It catches wrong or invented figures, not wrong names or beneficiaries.
- **Speed measured (2026-11-22):** 3.9 s per summary on average in the full run (1,893 grants in
  2 h 4 min); in the first measurements, 3.4–4.1 s on average and 2.3–5.1 s each, ~47 tokens/s,
  prompts of 1,000–2,800 tokens.
- **Gemini, tested on 2026-12-01** with one real call (the author's own key): `gemini-3.5-flash-lite`
  wrote a correct summary of grant 944815 in 1.6 s (2,916 input tokens, 181 output tokens), which
  passed the fact check. `LLM_PROVIDER=none` is the default of `.env.example`; changing only
  `LLM_PROVIDER` is enough, because a `LLM_MODEL` of another provider is ignored (`model_for`).

### Test fixtures

Real responses saved on 2026-11-09 for the ingestion tests (tasks 1.2, 1.3, 4.1):

- `ingestion-worker/tests/fixtures/bdns_search_page.json`: one page of `/convocatorias/busqueda` (3 items).
- `ingestion-worker/tests/fixtures/bdns_detail_competitive.json`: competitive call 939853 with an extract in `anuncios`.
- `ingestion-worker/tests/fixtures/bdns_detail_direct.json`: direct grant 940617, no dates and no extract.
