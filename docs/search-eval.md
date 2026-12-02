# Search evaluation

> Since 1 Dec 2026 all the code is under `src/`: file paths in this document are relative to `src/`, and the commands are run from `src/`.

Task 1.8 (2026-11-18), repeated in task 4.2 (24 Nov, see below).

**Summary of the final figures:** P@5 75 % and Hit@5 8 of 8 on the 8 test queries with relevant data
(24 Nov); minimum score 0.47 for the best result of a search and 0.55 for alerts and recommendations.
All the figures for the presentation: [final-figures.md](final-figures.md).

## Method

- **Data:** grants-db after the load of 2026-11-17 (`last_ingest_ok_at` = 16:21 UTC). It holds 1,748 competitive
  grants: 569 open, 226 closed, 950 with no deadline date (`unknown`) and 3 cancelled. Of these, 742 have the
  official extract (`text_source = 'extract'`) and 1,006 only the structured fields (`fields`).
- **Queries:** 10 needs written the way a user would write them, covering students, families, associations,
  companies, self-employed people and researchers. Three of them use a filter (`region` or `beneficiary`).
- **SQL check first.** Before reading the results, each query has a regex on the title and the extract of
  the grants, run with the same filters the search applies (not cancelled, not closed, region + `España`,
  beneficiary + unspecified). This shows whether relevant data exists at all. It separates "the search fails"
  from "there are no grants for this".
- **Search:** `GET /grants/search?q=…&limit=5`, default options (`include_closed=false`).
- **Judgement by hand.** Each of the top 5 counts as relevant (✔) if it matches the need *and* the person
  could apply (right kind of beneficiary). It counts as not relevant (✘) otherwise. A grant of another town or
  university is still ✔ when no region filter is set: the search does not know where the user lives.
- **Metrics:**
  - **Hit@5:** the top 5 has at least one relevant grant.
  - **P@5:** relevant grants out of 5.

The script is [`search-service/scripts/search_eval.py`](../src/search-service/scripts/search_eval.py). It prints the
SQL check and the top 5 of each query:

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding UTF8 search-service/scripts/search_eval.py | docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python -
```

The first line matters in Windows PowerShell 5.1: without it, the script reaches the container with its accents
mangled ("fútbol" as "fÃºtbol"), the queries change and the region filter "País Vasco" fails with a 422
(found in task 4.2). From Git Bash: `docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python - < search-service/scripts/search_eval.py`.

## Results

| # | Query | Filters | SQL: relevant grants exist? | Hit@5 | P@5 |
| --- | --- | --- | --- | --- | --- |
| 1 | soy estudiante de máster en Bilbao y quiero irme de Erasmus | `region=País Vasco` | No grant from the Basque Country. The 11 matches are other universities' Erasmus calls, wrongly tagged `España` | ✘ | 0/5 |
| 2 | becas para estudiar música en un conservatorio | — | Yes, 41 | ✔ | 4/5 |
| 3 | ayudas para el alquiler de vivienda para jóvenes | — | Yes, 36 | ✔ | 2/5 |
| 4 | subvención a empresas por contratar a personas desempleadas | — | Yes, 53 | ✔ | 4/5 |
| 5 | ayudas para asociaciones que organizan festivales y actividades culturales | `beneficiary=asociacion` | Yes, 35 | ✔ | 5/5 |
| 6 | quiero montar mi propio negocio como autónomo | — | Yes, 133 (38 with it in the title) | ✔ | 1/5 |
| 7 | ayudas para jóvenes agricultores que se incorporan al campo | — | **Almost none**. The one young-farmer call (Andalucía, 937392) is closed; only 938096 (Oiartzun, primary sector) is close | ✘ | 0/5 |
| 8 | contrato predoctoral para hacer el doctorado | — | Yes, 14 | ✔ | 4/5 |
| 9 | ayudas para personas con discapacidad o en situación de dependencia | `beneficiary=persona_fisica` | Yes, 52 | ✔ | 3/5 |
| 10 | ayudas para el comedor escolar y los libros de texto de mis hijos | — | Yes, 46 | ✔ | 5/5 |

**Summary**

- **8 of the 8 queries with data find a relevant grant in the top 5**, with a mean P@5 of 28/40 = **70 %**.
- The other two have no relevant data, which the SQL check confirms. The search cannot do better there:
  - **Q7:** the data has no open grant of that kind.
  - **Q1:** the data has nothing for the Basque Country, but the Erasmus calls of other universities showed up
    because of a region mapping problem (finding 1, fixed the same day: Q1 now has Hit@5 ✔ with 1/5).
- Counting all 10 queries: Hit@5 = 8/10.
- Response time: 0.1–0.2 s per query.

### Detail of the top 5

✔ relevant, ✘ not relevant. In brackets: the reason for ✘.

1. **Erasmus (País Vasco).** All five are Erasmus or international mobility calls of the universities of Salamanca,
   Alicante and the UPV of Valencia. They are on topic but **only for their own students**, so not for a student in
   Bilbao: ✘✘✘✘✘. They show up because they are tagged `España` (finding 1).
2. **Música.**
   - ✔ 938762, Requena prizes for students of music and other studies.
   - ✔ 935758, Beriain grants for music studies.
   - ✔ 942781, municipal grants for music studies.
   - ✘ 935646, bands contest (for bands, not students).
   - ✔ 935989, Cariñena study grants, which include music.
3. **Alquiler jóvenes.**
   - ✘ 935308, buying a rented home.
   - ✔ 941665, rent payment for young people in Ascó.
   - ✔ 939817, Etxebarri grants to help young people leave home.
   - ✘ 936628, for owners who rent out their homes.
   - ✘ 938475, "Vivienda Activa Leioa", also for owners.

   The results stick to the "alquiler" topic, but **the search does not tell tenant from owner**.
4. **Contratar desempleados.**
   - ✘ 941806, creating social-integration companies (not hiring).
   - ✔ 935302, hiring people at risk of exclusion.
   - ✔ 938097, hiring unemployed people.
   - ✔ 938729, employment plan for non-profits.
   - ✔ 935301, hiring in social-integration companies.
5. **Festivales (asociaciones).** All five are cultural-activity or festival grants for non-profit associations
   (Murcia, Alfajarín, Galicia and two in Cataluña): ✔✔✔✔✔.
6. **Montar un negocio.**
   - ✘ 936422, shops in rural villages.
   - ✘ 939653, support for existing SMEs.
   - ✘ 936628, rental housing.
   - ✔ 940878, new economic activity in the Basque Country.
   - ✘ 937353, business development in Andújar.

   Scores are low (0.37–0.44, against 0.6–0.8 in the other queries). See finding 2.
7. **Jóvenes agricultores.** The top 5 are farming grants (A Coruña associations, modernising farms, horse breeding,
   Formentera, and a women-in-rural-areas prize), but none of them is about young farmers starting out: ✘✘✘✘✘.
   The search finds the right sector, and the data has nothing better.
8. **Predoctoral.**
   - ✔ 940858, industrial doctorates (Valencia).
   - ✔ 936386, research staff training (Murcia).
   - ✘ 936309, ONCE-CRUE paid internships.
   - ✔ 937913 and ✔ 937912, Madrid predoctoral contracts (disability quota and general quota).
9. **Discapacidad / dependencia.**
   - ✔ 940198, therapy for children with disabilities.
   - ✘ 938636, spa programme for older people.
   - ✔ 937616, Albal grants for people with disabilities.
   - ✔ 935488, transport pass for over-65s and people with disabilities.
   - ✘ 935045, job-training grants (Vélez-Málaga).
10. **Comedor y libros.** Five grants for school books and materials (Remolinos, Galicia, Covelo, Comunidad
    Valenciana, and an infant-school grant): ✔✔✔✔✔. No school-meal grant appears, though there are some
    (937394, 939494). The query asks for two things and the books ones win.

## Findings

### 1. Local grants tagged as national (`España`) passed every region filter — fixed on 18 Nov

In the BDNS many **town councils and universities** give `ES - ESPAÑA` or `XXXX - TODO EL MUNDO` as their region,
so `normalize.py` mapped them to `España`. Of the 108 grants with region `España`, the issuing body was:

| `organo.nivel1` | Grants |
| --- | --- |
| LOCAL (town councils) | 49 |
| OTROS (universities and others) | 33 |
| ESTADO | 20 |
| AUTONOMICA | 6 |

So about 80 of them were not national, and because the region filter includes `España` they appeared for any
region. This is why Q1 returned the University of Alicante's Erasmus to a student in Bilbao.

**Fix** (`ingestion-worker/worker/regions.py`):

- `España` is now kept only for grants of the State.
- Other grants that give `ES` or `XXXX` get the community of their issuing body:
  - regional bodies: from the community's name;
  - town and provincial councils: from the BDNS catalog of local bodies (`/organos/agrupacion?idAdmon=L`, saved in
    `worker/data/local_bodies.json`);
  - universities and others: from the place at the end of their name ("Universidad de Alicante").
- If no community can be found, the region is `NULL`, and the grant only appears in searches without a region filter.

After `python -m worker.normalize --from-db`:

- 88 grants changed and were re-embedded.
- 85 of them got their community, and 3 got `NULL`: 2 from the Universidad de Alcalá (Madrid and Guadalajara)
  and 1 from "El Molar", a name found in two provinces.
- Only the 20 State grants are still `España`.

**Q1 after the fix:** the other universities' Erasmus calls no longer appear. The top 5 is now:

| # | Grant | Relevant? |
| --- | --- | --- |
| 1 | 938416, CIS postgraduate course | ✘ |
| 2 | 936148, IGN training grants | ✘ |
| 3 | 942269, "Luisa de Medrano" State mobility programme for university students | ✔ |
| 4 | 935789, Amurrio grants for young unemployed people | ✘ |
| 5 | 936166, vocational training prizes | ✘ |

Hit@5 is ✔ and P@5 is 1/5, and every result can now be used from the Basque Country. The data still has no
Erasmus call open to Basque students, so this is as good as the data allows. The other 9 queries have no region
filter and give the same top 5.

### 2. First-person queries score lower

"quiero montar mi propio negocio como autónomo" (Q6) gets weak results, but the same need written the way the
calls are written works much better:

| Query | Relevant grants in the top 5 |
| --- | --- |
| quiero montar mi propio negocio como autónomo | 940878 |
| ayudas para autónomos que inician su actividad | 938097 (line 2: unemployed people who become self-employed), 936649 (LEADER entrepreneurship), 941669 (self-employment in Almatret) |
| subvención para emprendedores que crean una empresa | 936259 (entrepreneurship and business succession) |

The embedding model compares the user's words with the official text. Informal phrasing ("montar un negocio")
is further from "fomento del autoempleo" than a formal phrasing.

Possible improvements, none applied:

- In phase 3, have the LLM rewrite the query in the style of the calls before embedding it. This is now the
  optional task 3.6 in PLAN.md (decided on 18 Nov).
- Try a model trained for asymmetric search (question → document), such as `multilingual-e5`.

### 3. Grants with no extract are found less often

The relevant Q6 grants that the SQL check found and the search missed are mostly `fields` only:

| Grant | Text source |
| --- | --- |
| 936809 Plan Emprende | fields |
| 942598 new self-employed in Cataluña | fields |
| 939213 cheque emprendedor | fields |
| 935720 Vila… self-employed | fields |

The ones that were found (940878, 941669) have an extract. With only the title and a few fields, a grant has
less text to match. 58 % of the data is `fields` only. This is the case for task **1.9 (PDF text)**.

**Done on 18 Nov (task 1.9), see "After task 1.9" below.** 939 of the 1,005 grants without an extract now have
the text of their PDF, and Q6 went from 1/5 to 4/5.

### 4. Known limitation: the search does not know who applies

- In Q3, grants for landlords appear next to grants for tenants.
- In Q4, a grant to create companies appears next to grants for hiring.

The `beneficiary` filter helps only partly, because a landlord and a tenant are both `persona_fisica`.
**Not going to be fixed** (decided on 18 Nov). The AI summary (task 3.1) will make the difference visible in the
detail view.

## After task 1.9: PDF text (18 Nov)

**What changed in the data.**

- The text of the call's PDF (`worker/pdf_text.py`, pypdf, no OCR) was taken for the 1,005 grants without an
  official extract.
- 939 got a text, on average 7,400 characters (at most 8,000). They are now embedded with `text_source = 'pdf'`.
- 64 had no extractable text (scanned PDFs, no call document, only annexes) and stay `fields`. Two more could not
  be downloaded and will be tried again by the next run.
- Text sources are now 742 `extract`, 939 `pdf` and 67 `fields`, against 742 and 1,006 before.
- Qdrant grew from about 5,200 to 14,741 chunks (10,479 new chunks for the 939 grants). A search still answers
  in 0.04–0.1 s.

**Change in the SQL check.** `search_eval.py` now also looks in `pdf_text`. That is why the candidate counts
went up (e.g. Q6: from 133 to 354). The relevance of each hit is still judged by hand, as before.

**Comparison.** "Before" is after the region fix of finding 1, so that only the PDF text changes between the two
columns. For Q2–Q10 it is the same top 5 as in the first evaluation.

| # | Query | P@5 before | P@5 after | What changed in the top 5 |
| --- | --- | --- | --- | --- |
| 1 | Erasmus (País Vasco) | 1/5 | 1/5 | Same top 5. Still no Erasmus call open to Basque students |
| 2 | Música / conservatorio | 4/5 | 4/5 | Three conservatory or music-school grants (939359, 937321, 938750) come in. Out go two music-study grants (935758, 942781), the bands contest and the Cariñena study grants. New ✘ at #1: 935762, a school-transport grant (Cervo) |
| 3 | Alquiler jóvenes | 2/5 | **4/5** | 939400 (rent grants for young people, Iurreta) and 940458 (rent grants, Peligros), both `pdf`, replace the two landlord grants |
| 4 | Contratar desempleados | 4/5 | 4/5 | 936108 (Viana, hiring grants, `pdf`) comes in; 938729 drops out |
| 5 | Festivales (asociaciones) | 5/5 | 4/5 | 940366 (El Casar, social welfare associations, `pdf`) pushes out 937804 (festivals in rural towns) |
| 6 | Montar un negocio | 1/5 | **4/5** | 935373 (self-employment), 941228 (entrepreneurship), 936640 (self-employed), 937790 (new self-employed), all `pdf` |
| 7 | Jóvenes agricultores | 0/5 | 0/5 | Still no data. The 13 SQL matches only mention "relevo generacional" or young farmers as a scoring criterion |
| 8 | Predoctoral | 4/5 | 3/5 | 939490 (doctoral theses, La Rioja ✔) comes in, but so does 939679 (doctorate prizes ✘), and the two Madrid predoctoral contracts drop out |
| 9 | Discapacidad / dependencia | 3/5 | **4/5** | 935711 (care of dependent people, Madrid, `pdf`) replaces 935045 (job training) |
| 10 | Comedor y libros | 5/5 | 5/5 | Two more book grants (937519, 935971, `pdf`); still no school-meal grant |
| | **8 queries with data (Q2–Q6, Q8–Q10)** | **28/40 (70 %)** | **32/40 (80 %)** | Hit@5 8/8 in both |
| | **All 10** | 29/50 | 33/50 | Hit@5 9/10 in both |

**Reading the comparison.**

- The PDF text helps most when the relevant grants had no extract. Q6 ("montar un negocio") was the worst query
  and is now one of the best: its relevant grants were nearly all `fields`.
- The drops are small (Q5, Q8). Longer texts mention more topics, so some grants that are only partly related now
  rank higher. Example: a social-welfare call for associations in Q5.
- Q7 shows the limit: no search can find grants that are not in the data.

## Minimum score for alerts (task 3.3, 23 Nov)

`POST /internal/match` (search-service) runs an alert among the new grants and only returns those
with a score of at least **0.55** (`MATCH_MIN_SCORE`, default in `app/routes/internal.py`). An
alert notifies the user, so it should rather miss a weak match than report nonsense. The public
search (`/grants/search`) has its own, lower minimum since task 4.2: see "Minimum score for the
search" below.

**How it was chosen.** `search_eval.py --calibrate` (same script, data of 22 Nov, 1,893 grants
with text) prints the score of each top-5 hit of the 10 test queries, marking with `*` the hits
the SQL check also finds (a stand-in for "relevant"), and the best score of 6 queries that no
grant should answer:

    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Get-Content -Raw -Encoding UTF8 search-service/scripts/search_eval.py | docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python - --calibrate

| Query with no grant to find | Best score |
| --- | --- |
| xqzwv plutonio marciano | 0.404 |
| asdf qwerty zxcv | 0.501 |
| receta de tortilla de patatas con cebolla | 0.479 |
| cómo cambiar la rueda de una bicicleta | 0.501 |
| letra de una canción de amor | 0.437 |
| resultados de la liga de fútbol de ayer | 0.649 |

| Minimum | Good hits kept (of 38) | Test queries with at least one | Off-topic queries that pass |
| --- | --- | --- | --- |
| 0.45 | 38 | 10 | 4 |
| 0.50 | 35 | 10 | 3 |
| 0.52 | 35 | 10 | 1 (football) |
| **0.55** | **34** | **10** | **1 (football)** |
| 0.60 | 31 | 8 | 1 (football) |

- **0.55** leaves every nonsense query out with a margin of 0.05 over the highest one (0.501), and
  every test query keeps at least one relevant grant. 0.52 keeps one more hit (Q6) but the margin
  is only 0.02; 0.60 loses Q1 and Q6 altogether.
- The hits lost are those of Q6 ("quiero montar mi propio negocio como autónomo": 0.459, 0.454,
  0.450, 0.524), the first-person query of finding 2. An alert saved from that search reports only
  its two best new grants.
- The football query is not nonsense: it finds sports grants for clubs and athletes (0.65), which
  are related. No minimum separates it from the real queries (Q6 scores lower).
- Checked live in Docker: "becas para estudiantes universitarios" since 15 Nov → 20 matches
  (0.70–0.76); "xqzwv plutonio marciano" → none.

To check the minimum again after changing the embedding model or the data, run the same command:
the right value depends on the model.

## Evaluation of 24 Nov (task 4.2)

The same 10 queries and script, on the data after the catch-up load of 24 Nov (2,103 grants, 1,938
with an AI summary; 7 new and 717 updated). Judged by hand as before.

| # | Query | P@5 18 Nov (after 1.9) | P@5 24 Nov | What changed in the top 5 |
| --- | --- | --- | --- | --- |
| 1 | Erasmus (País Vasco) | 1/5 | 1/5 | ✔ 942269, the State's "Luisa de Medrano" mobility grants. Still no Basque Erasmus call |
| 2 | Música / conservatorio | 4/5 | 3/5 | ✘ 943078 (Benimodo student grants, not about music) comes in at #5; still ✘ 935762 (school transport, Cervo) at #1 |
| 3 | Alquiler jóvenes | 4/5 | 4/5 | Four rent grants for young people, and ✘ 935308 (buying a rented home) |
| 4 | Contratar desempleados | 4/5 | 4/5 | ✘ 943436 comes in: SEPE projects whose beneficiaries are State bodies in Ceuta and Melilla, not companies |
| 5 | Festivales (asociaciones) | 4/5 | 4/5 | Same top 5 |
| 6 | Montar un negocio | 4/5 | 4/5 | Same top 5; ✘ 942857 (reopening shop premises) |
| 7 | Jóvenes agricultores | 0/5 | 0/5 | Still no data |
| 8 | Predoctoral | 3/5 | 2/5 | Two new university calls come in: ✘ 943722 (research-initiation grants) and ✘ 943120 (collaboration grants at a doctoral school) |
| 9 | Discapacidad / dependencia | 4/5 | 4/5 | ✔ 944114 (Sedaví) and ✔ 943447 (shower adaptation for older and disabled people, Peligros) come in |
| 10 | Comedor y libros | 5/5 | 5/5 | ✔ 943995 (school grants, Valle de Valdelucio) comes in |
| | **8 queries with data** | **32/40 (80 %)** | **30/40 (75 %)** | Hit@5 8/8 in both |
| | **All 10** | 33/50 | 31/50 | Hit@5 9/10 in both |

- **The search code has not changed since 18 Nov; the data has.** The two queries that lose a hit (Q2 and
  Q8) get new grants that share the words but not the purpose ("estudiantes", "doctorado").
- The minimum score added in this task changes none of these top 5: the output of the script is identical
  before and after (`diff` of both runs).

## Minimum score for the search (task 4.2, 24 Nov)

Semantic search always returns the closest grants, so a query no grant answers ("xqzwv plutonio
marciano") showed 10 results anyway. Now, **if even the best result of a search scores below 0.47**
(`SEARCH_MIN_SCORE`, default in `app/routes/grants.py`), `/grants/search` returns no results and
`approximate_available: true`, and the client says "No hay resultados claros para tu búsqueda" with a
"Ver resultados aproximados" button. The button asks again with `approximate=true` and shows the
results marked "Poco relevante" (in words, not only a color), after a notice that they probably do not
help.

**Why the minimum applies to the best result, not to each one.** The relevant hits of Q6 score
0.45–0.46, less than some nonsense queries (0.50). A minimum per result would either cut good results
or let nonsense through. Applied to the best result, it only decides whether the search found
something: a search that did keeps all its results, exactly as before.

**How 0.47 was chosen.** `search_eval.py --calibrate` (extended in this task) prints the best score of
the 10 test queries, of 14 everyday queries (the four examples of the home page and short ones such as
"becas" or "soy agricultor") and of 10 off-topic queries (four more than in task 3.3):

| Off-topic query | Best score |
| --- | --- |
| xqzwv plutonio marciano | 0.404 |
| chistes de gatos | 0.405 |
| letra de una canción de amor | 0.437 |
| el mejor móvil calidad precio | 0.443 |
| receta de tortilla de patatas con cebolla | 0.479 |
| asdf qwerty zxcv | 0.501 |
| cómo cambiar la rueda de una bicicleta | 0.501 |
| qué tiempo hará mañana en Bilbao | 0.529 |
| horario del metro de Madrid | 0.626 (transport grants) |
| resultados de la liga de fútbol de ayer | 0.649 (sports grants) |

| Real query with the lowest best score | Best score | Its best result |
| --- | --- | --- |
| Quiero montar mi propio negocio (home page example) | **0.498** | ✔ 935373, self-employment grants |
| soy agricultor | 0.504 | farmers' organisations, A Coruña |
| ayudas para pymes | 0.524 | grants to local councils, Burgos |
| placas solares | 0.530 | energy grants |
| Q6, the test query with the lowest best score | 0.574 | ✔ 935373 |

| Minimum | Real queries shown as "no clear results" | Off-topic queries that still get results |
| --- | --- | --- |
| 0.45 | none | 6 of 10 |
| **0.47** | **none** | **6 of 10** |
| 0.48 | none | 5 of 10 (catches "tortilla", 0.479, by 0.001) |
| 0.50 | "Quiero montar mi propio negocio" | 5 of 10 |
| 0.52 | + "soy agricultor" | 3 of 10 |
| 0.55 (the alerts' minimum) | + "placas solares", "ayudas para pymes" | 2 of 10 |

- **0.47** is halfway between the lowest real query (0.498) and the highest off-topic query below it
  (0.443): about 0.03 of margin on each side. It catches gibberish and the clearly unrelated queries
  (4 of 10) and **changes no real query**, as asked.
- **Limitation:** six off-topic queries still get results. Two find related grants (sports,
  transport); the other four score as high as short, first-person real queries, and no minimum
  separates them. Rewriting the query with the LLM (optional task 3.6) would raise the real ones, not
  lower the off-topic ones.
- Lower than the alerts' 0.55 on purpose: an alert notifies, so it should rather miss; a search the
  user just typed should rather show something.
- Checked through the gateway: "xqzwv plutonio marciano", "chistes de gatos", "letra de una canción de
  amor" and "el mejor móvil calidad precio" → "No hay resultados claros"; the four home-page examples,
  "soy agricultor" and "placas solares" → their usual 10 results. In the browser, with the keyboard,
  "Ver resultados aproximados" → 10 results marked "Poco relevante", the focus on the first one and
  `approximate=true` in the URL (a reload keeps them); 375 px without overflow.

To check the minimum again after changing the embedding model or the data, run the script with
`--calibrate`: the right value depends on the model.

## Query rewriting (task 3.6): tried and discarded (25 Nov)

**Idea.** Short and first-person queries score low ("quiero montar mi negocio"), because the calls use
the language of an administration ("ayudas al autoempleo"). When the best result of a search scored
below 0.60, the LLM (`qwen3:8b`) rewrote the query in that language and the search ran again; the
rewritten search was kept only if its best result scored higher.

**Acceptance criterion** (set before measuring): none of the 10 test queries gets worse in P@5, and the
first-person ones get better. **It failed**, so rewriting is **off by default** (`QUERY_REWRITE=false`,
also with Ollama). The code stays (`search-service/app/rewrite.py`, with its tests) and can be turned on
with `QUERY_REWRITE=true` to repeat the comparison:

    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Get-Content -Raw -Encoding UTF8 search-service/scripts/search_eval.py | docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python - --no-rewrite

and the same command without `--no-rewrite`.

**Results** (data of 25 Nov, judged by hand as before):

| Query | Rewritten as | P@5 without | P@5 with | What changed |
| --- | --- | --- | --- | --- |
| Q6 · quiero montar mi propio negocio como autónomo | "Ayuda para autónomos que quieren crear su propio negocio" | **4/5** | **2/5** | Three copies of the same Cantabria call for innovative technology-based companies (944301, 944322, 944325: one per *de minimis* regime) take places 1–3 and push out two self-employment grants (936640 Valdés, 937790 Barlovento) |
| Q1–Q5, Q7–Q10 | not rewritten (best score ≥ 0.60) | — | — | Identical top 5 (`diff` of both runs) |
| Quiero montar mi propio negocio (home page example) | "Ayuda para emprendedores que quiere crear su propio negocio" | about 3/5 | about 1/5 | The same three Cantabria copies, and a plan for existing SMEs (939653) |
| soy agricultor | "Ayuda para agricultores" | farming grants | farming grants | About the same |

- **Scores go up, relevance does not.** Q6's best score rose from 0.574 to 0.648, and "Quiero montar mi
  propio negocio" from 0.498 to 0.707, but the new top results are worse. A low score did not mean bad
  results: Q6 already found 4 relevant grants of 5 at 0.57. The rewrite makes the query more general
  ("crear su propio negocio") and loses the word that mattered ("autónomo").
- **Mixing both lists does not save it.** A reciprocal rank fusion (RRF) of the original and the
  rewritten top 10 gives Q6 3/5, still worse than 4/5 without rewriting.
- **Latency** (RTX 4060 Laptop, model loaded): the rewrite added 0.3–2.1 s to the queries that used it
  (1.5 s for Q6, 2.1 s for "Quiero montar mi propio negocio"), on top of a search that takes about
  0.06 s. A first probe on 16 queries gave 0.24–1.72 s, median 0.59 s.
- **Not tried, on purpose:** tuning the prompt with examples until Q6 improves. With 10 test queries
  that would fit the prompt to the evaluation, not to real searches.
- **Found on the way:** the same call registered several times (the three Cantabria copies) already
  takes a place in the top 5 of "Quiero montar mi propio negocio" without rewriting. Grouping
  near-identical calls is a separate improvement (proposed after this task).

## Near-identical grants grouped (task 4.6, 27 Nov)

The BDNS sometimes has the same call several times: the three Cantabria calls for innovative
technology-based companies (944301, 944322, 944325, one per *de minimis* regime), the seven
research contracts of the Universidad de Oviedo ("octubre extra 2", "extra 6"…), or the four lines of
one call of Sant Joan de Vilatorrada. They have the same text, so they score almost the same and fill
several places of a search. Now the search shows the best of each group with "y N más de la misma
convocatoria", the detail links to the others, and an alert reports a group once.

**Which grants are grouped.** Three rules were counted on the data of 25 Nov (2,103 grants, not
cancelled) before choosing:

| Rule | Groups | Grants | Hidden | Cantabria grouped? | Problem |
| --- | --- | --- | --- | --- | --- |
| Same normalized title + same issuing body | 13 | 27 | 14 | **No**: the titles end differently | Groups different calls that share a generic title (two Fundación Séneca calls with different texts and deadlines) |
| Same official text + same issuing body | 21 | 52 | 31 | Yes | Groups different lines that share one extract; **Q4 would drop from 4/5 to 3/5** (two relevant Canarias employment lines, 935301 and 935302, become one, and 941806, not relevant, comes in) |
| **Same issuing body + same official text + same first 80 characters of the normalized title** (kept) | **10** | **29** | **19** | Yes | Leaves the Canarias, Extremadura (lines A/B/C) and León lines apart |

"Normalized title": lower case, no accents, only letters and digits. "Official text": the extract, or the
PDF text when there is no extract, at least 200 characters (grants with less are never grouped). It is
a generated column, `grants.variant_key` (`grants-db/migrations/009_variant_key.sql`).

Some groups are different lines rather than copies (the four Sant Joan lines: education, sport,
equality, culture). The best scoring one is shown, and the title is part of the indexed text, so a
search about sport shows the sport line; the others are one click away in the detail.

**Evaluation** (`search_eval.py` before and after, data of 27 Nov):

- **The top 5 of the 10 test queries is identical** (`diff` of both runs): no query gets worse.
- Further down, Q6 loses two Cantabria copies (places 9 and 10).
- "Quiero montar mi propio negocio" (home page example): the three Cantabria calls (places 5, 6, 7)
  become one at place 5, with "y 2 más de la misma convocatoria"; 937790 (new self-employed workers,
  Barlovento, relevant) moves up from 9 to 7.
- Alerts, checked through `/internal/match` in Docker: of the Oviedo group (3 still open) only 940677
  is reported.

**Change of 29 Nov (migration `010_variant_key_extracto.sql`).** The normalized title now drops a leading
"Extracto", "Extracto de la/del/de los/de las/de", so "Extracto de la Orden…" and "Orden…" of the same call
fall in the same group (944168 and 944395). On the data of that day: from 12 to **13 groups** (34 to **36
grants**). `search_eval.py` before and after the migration gave **identical output** (empty `diff`): none of
the 10 queries changes. 944661 stays apart: it is another record of the same series ("Advertidos errores en
Extracto de la Orden…") with an extract of its own, so the "same text" rule does not join it.
