# Final figures

Figures for the final presentation, each with where it comes from. **Data snapshot: 9 Dec 2026**, after
that day's BDNS load (`ok`: 124 new grants, 310 updated) and the final export of the demo data (task 4.4b).
The previous snapshot (1 Dec) is given in brackets where it changed.

## Data

| Figure | Value | Source |
| --- | --- | --- |
| Grants in grants-db | **2,563** (competitive calls only; 2,371 on 1 Dec), first loaded between 14 Oct and 9 Dec 2026 | SQL, 9 Dec |
| By status (9 Dec) | 704 open, 521 closed, 1,335 without a deadline date, 3 cancelled | SQL, `status` calculated at read time |
| Text that was embedded | 1,189 official extract, 1,291 PDF text, 83 only the structured fields | `text_source` |
| AI summaries | **2,137 stored** (2,008 on 1 Dec), 5 rejected by the amount/date check (`needs_review`), 338 pending (written at most 50 per load) | SQL, 9 Dec |
| Vectors in Qdrant | **21,243** fragments (19,645 on 1 Dec; 768 dimensions, cosine) | `count('grant_chunks')` |
| Near-identical grants grouped | 19 groups, 50 grants (13 and 36 on 1 Dec; task 4.6 + migration 010) | SQL on `variant_key` |
| First real 30-day load (15 Nov) | 6,904 entries in the BDNS list → 1,616 competitive calls, 0 failures, 63 min | PLAN.md, task 1.5 |
| Calls left out | about 5 of every 6 calls in the BDNS are direct grants to a named entity | docs/architecture.md |
| Demo data (final export, 9 Dec) | 400 grants open on 15 Dec or without a deadline date, 352 with a summary, 1.17 MB, the six grants of the demo script included; loads and re-embeds in about 3 min on a CPU | task 4.4b |

## Tests

**602 automated tests, all passing** (597 on 3 Dec 2026, after moving the code to `src/`, the changes to run without a GPU and the assistant fix; +3 in the worker on 9 Dec for the demo export; +2 in the gateway on 10 Dec, after the test from a clean clone).

| Part | Framework | Tests |
| --- | --- | --- |
| Web client (includes the axe-core audit of every view) | Vitest + jsdom | 146 |
| Gateway | Vitest + `fastify.inject()` | 51 |
| users-service | Vitest + `fastify.inject()` | 79 |
| search-service | pytest | 138 |
| ingestion-worker (also `common/` and the LLM adapter) | pytest | 188 |

Also: `tsc` without errors, `ruff check` and `ruff format --check` clean, **0 axe-core violations** (WCAG 2.2 A/AA
and best practices) in jsdom and in Chrome, contrast included (docs/frontend-review.md).

## Search quality (docs/search-eval.md)

10 natural-language queries, each checked first with SQL to know whether relevant grants exist; the top 5
judged by hand. Two queries have no relevant data, so the main figure counts the 8 that do.

| Date | Change | P@5 (8 queries with data) | Hit@5 |
| --- | --- | --- | --- |
| 18 Nov | Task 1.8, first evaluation | 28/40 = **70 %** | 8/8 |
| 18 Nov | Task 1.9, text of the PDFs embedded | 32/40 = **80 %** | 8/8 |
| 24 Nov | Task 4.2, same search on newer data | 30/40 = **75 %** | 8/8 |

- **Minimum score of the search: 0.47**, applied to the *best* result. Calibrated with `search_eval.py --calibrate`:
  no real query is hidden (the lowest real one scores 0.498), and 4 of 10 off-topic queries get "No hay resultados
  claros". The top 5 of the 10 test queries is identical before and after the threshold.
- **Minimum score of the alerts and recommendations: 0.55**: no nonsense query passes it (highest 0.501).
- **Grouping of near-identical grants (task 4.6):** the top 5 of the 10 queries is identical before and after;
  in "Quiero montar mi propio negocio" 3 copies of the same Cantabria call become 1 "y 2 más". Migration 010
  (29 Nov) also left the 10 queries identical (`diff` empty).
- **GraphQL vs REST (task 4.7):** the 10 queries, with and without `approximate`, and the detail of each first
  result give the same answers in the same order through both APIs.

## Discarded: query rewriting with the LLM (task 3.6)

Rewriting the query in the style of an official call raised the scores but not the relevance:

| | Without rewriting | With rewriting |
| --- | --- | --- |
| Q6 ("quiero montar mi propio negocio como autónomo") P@5 | 4/5 | **2/5** (3 copies of one Cantabria call came in) |
| "Quiero montar mi propio negocio" | about 3/5 | 1/5 |
| Other 9 queries | — | identical |
| Added latency | — | 0.3–2.1 s (search alone: about 0.06 s) |

Mixing both lists (RRF) left Q6 at 3/5. Result: implemented and tested, but **off by default** (`QUERY_REWRITE=false`).

## Assistant "¿Cumplo los requisitos?" (docs/assistant-eval.md)

9 real questions on 3 grants (two with an official extract, one with PDF text), including three whose answer is not
in the text and one asking for a verdict. Checked by hand against the official text.

| Prompt version | Right answers |
| --- | --- |
| v1 | 5 of 9 |
| **v3 (current)** | **9 of 9** |
| v3 + closing sentence removed (3 Dec), the 9 plus the demo question on 936415 | **10 of 10** |

Re-run of 3 Dec: first piece of text after 0.7–1.4 s, whole answer in 1.2–4.0 s.

## Measured times

| What | Time | Conditions |
| --- | --- | --- |
| Search (`/grants/search`) | **0.038 s on average** through the gateway (0.034–0.044 s; 0.04–0.1 s before, 0.1–0.2 s in task 1.6) | 9 Dec: the 10 queries of `search_eval.py` 3 times each after one warm-up round, CPU embeddings, 2,563 grants |
| Recommendations ("Convocatorias para ti") | 0.1–0.3 s | 13 interests, through the gateway |
| AI summary | **3.9 s per grant** on average in the full run (first measurements: 2.3–5.1 s each) | `qwen3:8b` Q4_K_M, RTX 4060 Laptop, 100 % GPU, 6.0 GB VRAM, about 47 tokens/s |
| AI summary with Gemini (one real call, 1 Dec) | **1.6 s** (2,916 input tokens, 181 output); correct and it passed the amount/date check | `gemini-3.5-flash-lite`, Gemini API with the author's own free key, grant 944815 |
| All the pending summaries (22 Nov) | 1,893 grants in 2 h 4 min: 1,868 saved, 4 rejected by the check, 21 malformed (retried later) | same |
| Assistant, first piece of text | **0.2–2.2 s** | model loaded, streaming |
| Assistant, whole answer | **0.8–6.7 s** | model loaded |
| First question after starting | 19.6 s → **1.5 s** with the warm-up of search-service | task 3.5 adjustment |
| Loading the demo data | about 3 min (3,687 fragments) | CPU |
| First real load (30 days) | 63 min (60 of them at 1 request/s to the BDNS) | |

## How to repeat the data figures

From `src/`, with the stack up:

```powershell
docker compose exec -T grants-db psql -U grantlens -d grants -c "select count(*), count(ai_summary), count(*) filter (where ai_summary_status='needs_review') from grants"
```
```powershell
docker compose exec -T grants-db psql -U grantlens -d grants -c "select text_source, count(*) from grants group by 1"
```
```powershell
docker compose exec -T search-service python -c "from qdrant_client import QdrantClient; print(QdrantClient(url='http://qdrant:6333').count('grant_chunks').count)"
```
