"""Search evaluation (tasks 1.8 and 4.2). See docs/search-eval.md.

For each test query it prints:
  1. the SQL check: grants in grants-db whose title or text (the extract, or the PDF text when
     there is no extract) matches a regex for the topic,
     with the same filters the search applies (not cancelled, not closed, region, beneficiary);
  2. the top 5 of /grants/search, with "*" on hits that the SQL check also found.

The SQL check only tells whether relevant data exists; the relevance of each hit is judged by hand.

Run it inside the search-service container (it needs GRANTS_DB_URL and the API on port 8000):
    Get-Content -Raw search-service/scripts/search_eval.py | docker compose exec -T -e PYTHONIOENCODING=utf-8 search-service python -

With --calibrate (after the "-") it prints the scores used to choose the minimum score of
/internal/match (task 3.3) instead.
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


def search(query: str, params: dict) -> list[dict]:
    url = API + "?" + urllib.parse.urlencode({"q": query, "limit": 5, **params})
    with urllib.request.urlopen(url) as response:
        return json.load(response)["results"]


# Queries that no grant should answer (task 3.3): the minimum score of /internal/match must
# leave all of them with no result.
NONSENSE = [
    "xqzwv plutonio marciano",
    "asdf qwerty zxcv",
    "receta de tortilla de patatas con cebolla",
    "resultados de la liga de fútbol de ayer",
    "cómo cambiar la rueda de una bicicleta",
    "letra de una canción de amor",
]


def calibrate(conn: psycopg.Connection) -> None:
    """Scores of the hits the SQL check also finds (good hits) against the best score of
    each nonsense query, to choose the minimum score of /internal/match (task 3.3)."""
    worst_nonsense = 0.0
    nonsense_best: list[tuple[str, float]] = []
    print("\n=== Nonsense queries: best score")
    for query in NONSENSE:
        hits = search(query, {})
        best = hits[0]["score"] if hits else 0.0
        worst_nonsense = max(worst_nonsense, best)
        nonsense_best.append((query, best))
        print(f"   {best:.3f}  {query}")

    print("\n=== Test queries: score of each top-5 hit (* = also found by the SQL check)")
    good_scores = []
    for qid, query, params, regex in QUERIES:
        rows = conn.execute(
            SQL, {"re": regex, "region": params.get("region"), "benef": params.get("beneficiary")}
        ).fetchall()
        candidates = {r[0] for r in rows}
        marks = []
        for hit in search(query, params):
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

            print(f"\n=== Q{qid}: {query}  {params}")
            print(f"SQL: {len(rows)} candidates ({len(in_title)} with the words in the title)")
            for code, title, region, status in in_title[:6]:
                print(f"   sql  {code} [{region}, {status}] {title[:110]}")
            for i, hit in enumerate(search(query, params), 1):
                mark = "*" if hit["bdns_code"] in candidates else " "
                print(
                    f" {i}.{mark} {hit['bdns_code']} [{hit['region']}, {hit['status']}] "
                    f"{hit['score']:.3f} {hit['title'][:110]}"
                )


if __name__ == "__main__":
    main()
