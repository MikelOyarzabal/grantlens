# GraphQL API (task 4.7)

> Since 1 Dec 2026 all the code is under `src/`: file paths in this document are relative to `src/`, and the commands are run from `src/`.

A read-only GraphQL endpoint over the same data as the REST API: an additional programmatic
interface. It has **no logic of its own**: `searchGrants` runs the same function as
`GET /api/grants/search` and `grant` the same as `GET /api/grants/{bdns_code}`
(`search-service/app/routes/grants.py`: `run_search` and `load_detail`), so both interfaces always
give the same results, in the same order: the same filters, minimum score (0.47), approximate results
and grouping of near-identical grants. There are no mutations: saving grants, alerts and the
assistant stay in the REST API.

| | |
| --- | --- |
| Endpoint | `POST http://localhost:8080/api/graphql` (also `GET` with `?query=`) |
| Explorer | <http://localhost:8080/graphiql/> (opening `/api/graphql` in a browser goes there) |
| Session | Not needed: the same data as the public REST routes |
| Rate limit | The gateway's general one: 100 requests per minute per IP, shared with the REST API |
| Implementation | Strawberry 0.341 in search-service (`app/graphql_api.py`), mounted at `/graphql`; the gateway publishes it as `/api/graphql` |

## GraphiQL without the internet

GraphiQL is served by the gateway itself, with no CDN: `client/public/graphiql/index.html` loads
GraphiQL 3.9 and React 18 from `/graphiql/vendor/`. Those files come from the client's development
dependencies (`graphiql`, `react`, `react-dom`) and are copied there by `client/vite.config.ts` when the
client is built, so they are in the gateway image and are not committed. Strawberry's own GraphiQL page
(which loads everything from a CDN) is replaced by a redirect to it. Checked in the browser: every
request of the page goes to `localhost:8080`.

With `npm run dev` (Vite on :5173) the page has no vendor files: use the gateway, :8080.

## Schema

```graphql
type Query {
  "Semantic search of grants, as GET /api/grants/search (same results)"
  searchGrants(q: String!, region: Region, beneficiary: BeneficiaryType, deadlineAfter: Date,
               includeClosed: Boolean! = false, limit: Int! = 10, approximate: Boolean! = false): SearchResponse!
  "One grant by its BDNS code, as GET /api/grants/{bdnsCode}; null if it does not exist"
  grant(bdnsCode: String!): Grant
}

type SearchResponse { query: String!  results: [SearchResult!]!  minScore: Float!  approximate: Boolean!
                      approximateAvailable: Boolean!  rewrittenQuery: String }
type SearchResult   { bdnsCode title issuingBody region deadline status score snippet hasSummary variantCount }
type Grant          { bdnsCode title issuingBody region beneficiaryTypes budgetEur openDate deadline deadlineText
                      status sourceUrl boeId purpose regulatoryBases regulatoryBasesUrl applicationUrl extract
                      textSource aiSummary aiSummaryModel aiSummaryAt updatedAt assistantEnabled
                      variants: [GrantVariant!]! }
type GrantVariant   { bdnsCode title deadline status }

enum Region { ESPANA ANDALUCIA ARAGON ASTURIAS CANARIAS CANTABRIA CASTILLA_Y_LEON CASTILLA_LA_MANCHA
              CATALUNA CEUTA COMUNIDAD_DE_MADRID COMUNIDAD_VALENCIANA EXTREMADURA GALICIA ISLAS_BALEARES
              LA_RIOJA MELILLA NAVARRA PAIS_VASCO REGION_DE_MURCIA }   # the REST values, without accents
enum BeneficiaryType { PERSONA_FISICA ASOCIACION PYME_AUTONOMO GRAN_EMPRESA SIN_ESPECIFICAR }
```

The complete schema, with every description, is in GraphiQL ("Docs") or by introspection. The field
names are the REST ones in camelCase (`bdns_code` → `bdnsCode`).

**Errors** follow GraphQL: an `errors` list, with `extensions.code = "VALIDATION_ERROR"` for invalid
arguments (`q` of 2–500 characters, `limit` 1–50, `bdnsCode` digits only). An unknown grant is `null`,
not an error. An unknown enum value is refused by the schema itself. A body that is not UTF-8 (for
example Latin-1 from a Windows shell) answers HTTP 400 with the common REST error format,
`{"error": {"code": "VALIDATION_ERROR", ...}}` (since 1 Dec 2026; before, a 500). `grant` also has
`assistantEnabled`: whether the server has an LLM for the assistant (`false` with `LLM_PROVIDER=none`).

**Protections:** at most 50 results per search, as in REST; the detail of a grant is only reachable
through `grant(...)`, never 50 at once from a search; queries at most 6 levels deep (the schema has no
cycles: the deepest query today has 3); no batched queries (a JSON array answers 400).

## Examples

PowerShell:

```powershell
$body = @{ query = '{ searchGrants(q: "ayudas para el comedor escolar y los libros de texto de mis hijos", limit: 3) { minScore results { bdnsCode title score variantCount } } }' } | ConvertTo-Json
Invoke-RestMethod http://localhost:8080/api/graphql -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) | ConvertTo-Json -Depth 6
```

curl (Git Bash, Linux, macOS):

```bash
curl -s http://localhost:8080/api/graphql -H 'Content-Type: application/json' \
  -d '{"query":"{ grant(bdnsCode: \"936415\") { title deadline status aiSummary variants { bdnsCode title } } }"}'
```

With variables and filters:

```graphql
query Search($q: String!) {
  searchGrants(q: $q, region: PAIS_VASCO, beneficiary: PERSONA_FISICA, limit: 5) {
    approximateAvailable
    results { bdnsCode title region deadline status score variantCount }
  }
}
# variables: { "q": "becas para estudiantes universitarios" }
```

## Same results as REST

- **Test** (`search-service/tests/test_graphql.py`): the 10 test queries of `search_eval.py` with their
  filters, each one with and without `approximate`, plus a grouped call, sent to REST and to GraphQL
  with the same fake data: the answers are compared field by field and must be identical.
- **Real data** (`search-service/scripts/compare_graphql.py`, through the gateway, 27 Nov): the same 10
  queries, with and without `approximate`, and the detail of the first result of each: **all the same**.

  ```powershell
  search-service\.venv\Scripts\python search-service/scripts/compare_graphql.py
  ```

  It sends about 50 requests: run it once a minute at most, or the rate limit answers 429.
- **Found on the way:** two grants with the same text (935301 and 935302) tie on the score, and Qdrant
  did not keep their order from one call to the next. Ties now go by BDNS code
  (`search.search_chunks`), so a search always gives the same order.
