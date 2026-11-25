"""Search evaluation (tasks 1.8 and 4.2). See docs/search-eval.md.

For each test query it prints:
  1. the SQL check: grants in grants-db whose title or text (the extract, or the PDF text when
     there is no extract) matches a regex for the topic,
     with the same filters the search applies (not cancelled, not closed, region, beneficiary);
  2. the top 5 of /grants/search, with "*" on hits that the SQL check also found.

The SQL check only tells whether relevant data exists; the relevance of each hit is judged by hand.

Run it inside the search-service container (it needs GRANTS_DB_URL and the API on port 8000).
In Windows PowerShell, set the output encoding first, or the accents reach the container mangled:
    $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Get-Content -Raw -Encoding UTF8 search-service/scripts/search_eval.py | docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python -

With --calibrate (after the "-") it prints the scores used to choose the minimum scores instead:
of /internal/match (task 3.3) and of /grants/search (task 4.2).

With --no-rewrite, every search is sent with rewrite=false (task 3.6): run the script with and
without it to compare the search with and without query rewriting.
"""

import json
import os
import re
import sys
import urllib.parse
import urllib.request

import psycopg

API = "http://localhost:8000/grants/search"

# (id, query, search parameters, regex that a relevant grant has in its title or extract)
QUERIES = [
    (
        1,
        "soy estudiante de máster en Bilbao y quiero irme de Erasmus",
        {"region": "País Vasco"},
        r"erasmus|movilidad|estancias? en el extranjero|intercambio",
    ),
    (2, "becas para estudiar música en un conservatorio", {}, r"conservatori|m[uú]sica|ense[nñ]anzas art[ií]sticas"),
    (3, "ayudas para el alquiler de vivienda para jóvenes", {}, r"alquiler|arrendamiento|bono alquiler"),
    (4, "subvención a empresas por contratar a personas desempleadas", {}, r"contrataci[oó]n|contratar|desemplead"),
    (
        5,
        "ayudas para asociaciones que organizan festivales y actividades culturales",
        {"beneficiary": "asociacion"},
        r"festival|actividades culturales|programaci[oó]n cultural",
    ),
    (
        6,
        "quiero montar mi propio negocio como autónomo",
        {},
        r"emprend|autoemple|aut[oó]nom|inicio de actividad|creaci[oó]n de empresas",
    ),
    (
        7,
        "ayudas para jóvenes agricultores que se incorporan al campo",
        {},
        r"j[oó]ven(es)? agricult|relevo generacional|incorporaci[oó]n de j[oó]venes|primera instalaci[oó]n",
    ),
    (
        8,
        "contrato predoctoral para hacer el doctorado",
        {},
        r"predoctoral|doctorad|formaci[oó]n de personal investigador|FPI|FPU",
    ),
    (
        9,
        "ayudas para personas con discapacidad o en situación de dependencia",
        {"beneficiary": "persona_fisica"},
        r"discapacidad|dependencia|diversidad funcional",
    ),
    (
        10,
        "ayudas para el comedor escolar y los libros de texto de mis hijos",
        {},
        r"comedor|libros de texto|material escolar|material did[aá]ctico",
    ),
]

# Same filters as /grants/search with include_closed=false (PLAN.md section 6).
SQL = """
SELECT bdns_code, title, region,
       CASE WHEN deadline IS NULL THEN 'unknown' ELSE 'open' END AS status
FROM grants
WHERE status <> 'cancelled'
  AND (deadline IS NULL OR deadline >= current_date)
  AND (title ~* %(re)s OR coalesce(full_text, pdf_text, '') ~* %(re)s)
  AND (%(region)s::text IS NULL OR region IN (%(region)s, 'España'))
  AND (%(benef)s::text IS NULL OR %(benef)s = ANY(beneficiary_types)
       OR beneficiary_types = '{}' OR 'sin_especificar' = ANY(beneficiary_types))
ORDER BY (title ~* %(re)s) DESC, deadline NULLS LAST
"""


def search(query: str, params: dict, approximate: bool = False) -> list[dict]:
    """Top 5. With approximate, also when no result reaches the minimum score (task 4.2)."""
    extra = {"approximate": "true"} if approximate else {}
    if "--no-rewrite" in sys.argv:
        extra["rewrite"] = "false"
    url = API + "?" + urllib.parse.urlencode({"q": query, "limit": 5, **params, **extra})
    with urllib.request.urlopen(url) as response:
        body = json.load(response)
    REWRITTEN[query] = body.get("rewritten_query")
    return body["results"]


REWRITTEN: dict[str, str | None] = {}  # task 3.6: what the LLM searched instead, if anything


# Queries that no grant should answer (task 3.3): the minimum score of /internal/match must
# leave all of them with no result. The last four were added in task 4.2.
NONSENSE = [
    "xqzwv plutonio marciano",
    "asdf qwerty zxcv",
    "receta de tortilla de patatas con cebolla",
    "resultados de la liga de fútbol de ayer",
    "cómo cambiar la rueda de una bicicleta",
    "letra de una canción de amor",
    "qué tiempo hará mañana en Bilbao",
    "el mejor móvil calidad precio",
    "horario del metro de Madrid",
    "chistes de gatos",
]


# Everyday queries that must keep their results in /grants/search (task 4.2): the examples of
# the home page and short queries, which score lower than the long test queries.
EVERYDAY = [
    "Soy estudiante de máster y quiero irme de Erasmus",
    "Quiero montar mi propio negocio",
    "Ayudas al alquiler de vivienda para jóvenes",
    "Subvenciones para una asociación cultural",
    "becas",
    "ayudas para autónomos",
    "placas solares",
    "comprar un coche eléctrico",
    "ayudas para mayores de 65 años",
    "soy agricultor",
    "quiero estudiar un máster",
    "ayudas para pymes",
    "deporte",
    "reformar mi casa",
]


def calibrate(conn: psycopg.Connection) -> None:
    """Scores of the hits the SQL check also finds (good hits) against the best score of
    each nonsense query, to choose the minimum score of /internal/match (task 3.3)."""
    worst_nonsense = 0.0
    nonsense_best: list[tuple[str, float]] = []
    print("\n=== Nonsense queries: best score")
    for query in NONSENSE:
        hits = search(query, {}, approximate=True)
        best = hits[0]["score"] if hits else 0.0
        worst_nonsense = max(worst_nonsense, best)
        nonsense_best.append((query, best))
        print(f"   {best:.3f}  {query}")

    print("\n=== Test queries: score of each top-5 hit (* = also found by the SQL check)")
    good_scores = []
    best_by_query = {}
    for qid, query, params, regex in QUERIES:
        rows = conn.execute(
            SQL, {"re": regex, "region": params.get("region"), "benef": params.get("beneficiary")}
        ).fetchall()
        candidates = {r[0] for r in rows}
        marks = []
        hits = search(query, params, approximate=True)
        best_by_query[qid] = hits[0]["score"] if hits else 0.0
        for hit in hits:
            good = hit["bdns_code"] in candidates
            marks.append(f"{hit['score']:.3f}{'*' if good else ' '}")
            if good:
                good_scores.append((hit["score"], qid))
        print(f"   Q{qid:<2} {'  '.join(marks)}")

    print(f"\nBest nonsense score: {worst_nonsense:.3f}")
    for threshold in (0.45, 0.50, 0.52, 0.55, 0.60):
        kept = [s for s, _ in good_scores if s >= threshold]
        queries = {q for s, q in good_scores if s >= threshold}
        passing = [q for q, b in nonsense_best if b >= threshold]
        flag = f"  <- passes: {passing}" if passing else ""
        print(
            f"   min {threshold:.2f}: keeps {len(kept)}/{len(good_scores)} good hits, "
            f"{len(queries)} queries with at least one{flag}"
        )

    # /grants/search (task 4.2): the minimum applies to the BEST result of a search. Below it the
    # search shows "No hay resultados claros"; above it, every result as before.
    print("\n=== /grants/search: best score of each test query")
    for qid, best in best_by_query.items():
        print(f"   Q{qid:<2} {best:.3f}")
    lowest_test = min(best_by_query.values())
    print(f"Lowest best score of a test query: {lowest_test:.3f}")

    print("\n=== /grants/search: best score of everyday queries")
    everyday_best = []
    for query in EVERYDAY:
        hits = search(query, {}, approximate=True)
        best = hits[0]["score"] if hits else 0.0
        everyday_best.append((query, best))
        rewritten = f"  [rewritten: {REWRITTEN[query]}]" if REWRITTEN.get(query) else ""
        print(f"   {best:.3f}  {query}  ->  {hits[0]['title'][:70] if hits else '-'}{rewritten}")

    for threshold in (0.44, 0.45, 0.46, 0.47, 0.48, 0.50, 0.52, 0.55):
        unclear = [f"Q{q}" for q, b in best_by_query.items() if b < threshold]
        unclear += [q for q, b in everyday_best if b < threshold]
        answered = [q for q, b in nonsense_best if b >= threshold]
        print(
            f"   min {threshold:.2f}: real queries shown as unclear: {unclear or 'none'}; "
            f"off-topic queries still answered: {len(answered)} of {len(nonsense_best)}"
        )


def main() -> None:
    with psycopg.connect(os.environ["GRANTS_DB_URL"]) as conn:
        if "--calibrate" in sys.argv:
            calibrate(conn)
            return
        for qid, query, params, regex in QUERIES:
            rows = conn.execute(
                SQL, {"re": regex, "region": params.get("region"), "benef": params.get("beneficiary")}
            ).fetchall()
            in_title = [r for r in rows if re.search(regex, r[1], re.IGNORECASE)]
            candidates = {r[0] for r in rows}

            hits = search(query, params)
            print(f"\n=== Q{qid}: {query}  {params}")
            if REWRITTEN.get(query):
                print(f"Rewritten by the LLM: {REWRITTEN[query]}")
            print(f"SQL: {len(rows)} candidates ({len(in_title)} with the words in the title)")
            for code, title, region, status in in_title[:6]:
                print(f"   sql  {code} [{region}, {status}] {title[:110]}")
            for i, hit in enumerate(hits, 1):
                mark = "*" if hit["bdns_code"] in candidates else " "
                print(
                    f" {i}.{mark} {hit['bdns_code']} [{hit['region']}, {hit['status']}] "
                    f"{hit['score']:.3f} {hit['title'][:110]}"
                )


if __name__ == "__main__":
    main()
