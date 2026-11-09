# GrantLens architecture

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

Endpoints we do **not** need: `/convocatorias/ultimas` (same as search without filters),
`/convocatorias/documentos` and `/convocatorias/pdf` (binary PDFs), `/concesiones/*`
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
| `region` | `regiones[].descripcion` | Strings like `ES21 - PAÍS VASCO` or `ES243 - Zaragoza` (NUTS code + name, any level), possibly several. See open decision D |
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

| id | BDNS value | Who it is in GrantLens terms |
| --- | --- | --- |
| 1 | PERSONAS FÍSICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA | individuals, students |
| 2 | PERSONAS JURÍDICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA | associations, foundations, non-profits |
| 3 | PYME Y PERSONAS FÍSICAS QUE DESARROLLAN ACTIVIDAD ECONÓMICA | SMEs and self-employed |
| 4 | GRAN EMPRESA | large companies |
| 5 | SIN INFORMACION ESPECIFICA | not specified |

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
- `max_amount_eur` stays NULL; the UI shows `budget_eur`.

### Test fixtures

Real responses saved on 2026-11-09 for the ingestion tests (tasks 1.2, 1.3, 4.1):

- `ingestion-worker/tests/fixtures/bdns_search_page.json`: one page of `/convocatorias/busqueda` (3 items).
- `ingestion-worker/tests/fixtures/bdns_detail_competitive.json`: competitive call 939853 with an extract in `anuncios`.
- `ingestion-worker/tests/fixtures/bdns_detail_direct.json`: direct grant 940617, no dates and no extract.
