"""Recommendations from the profile ("Convocatorias para ti"), without an LLM.

Each interest of the fixed list has a search written by hand in the words of an official call
(task 3.6 showed that first-person queries score low, and that an LLM rewrite does not help).
The profile chooses the variant (who applies, young or not) and the filters (region, who applies).
Each interest is searched on its own and the results are taken in turn, one of each interest, so
that two interests share the list; scores of different queries are not compared.

Without a region in the profile, only grants of the State ('España') are recommended: they apply
everywhere, while a local grant of another community would only apply to its residents.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from qdrant_client import QdrantClient

from app import search
from common.embeddings import Embedder
from common.models import NATIONAL

AgeRange = Literal["under_18", "18_25", "26_35", "36_50", "51_65", "over_65"]
YOUNG = {"under_18", "18_25", "26_35"}  # "jóvenes" in Spanish calls usually goes up to 30 or 35
PER_INTEREST = 10  # results kept per interest before taking them in turn


@dataclass(frozen=True)
class Interest:
    label: str  # Spanish, as the client shows it
    query: str
    by_beneficiary: dict[str, str] = field(default_factory=dict)
    young: str | None = None  # for young individuals (persona_fisica or no type)


# Same ids as users-service (src/schemas/common.js, INTERESTS) and the client.
INTERESTS: dict[str, Interest] = {
    "educacion": Interest(
        "Educación y becas",
        "becas y ayudas al estudio para estudiantes universitarios y de formación profesional",
    ),
    "movilidad": Interest(
        "Estudiar en el extranjero",
        "becas de movilidad internacional y Erasmus para estudiar en el extranjero",
    ),
    "investigacion": Interest(
        "Investigación",
        "contratos predoctorales y ayudas a la investigación científica",
    ),
    "emprender": Interest(
        "Emprender",
        "ayudas para el inicio de actividad de personas emprendedoras y nuevos autónomos",
    ),
    "empleo": Interest(
        "Empleo y formación",
        "ayudas para la formación y la inserción laboral de personas desempleadas",
        by_beneficiary={
            "pyme_autonomo": "ayudas a empresas y autónomos para la contratación de personas desempleadas",
            "gran_empresa": "ayudas a empresas para la contratación de personas desempleadas",
            "asociacion": "subvenciones a entidades sin ánimo de lucro para programas de formación y empleo",
        },
        young="ayudas para la formación y la inserción laboral de jóvenes desempleados",
    ),
    "innovacion": Interest(
        "Innovación y digitalización",
        "ayudas a proyectos de innovación, I+D y transformación digital de empresas",
    ),
    "vivienda": Interest(
        "Vivienda",
        "ayudas al alquiler de vivienda habitual",
        young="ayudas al alquiler de vivienda para jóvenes",
    ),
    "familia": Interest(
        "Familia e infancia",
        "ayudas a familias con hijos para comedor escolar, libros de texto y conciliación",
    ),
    "social": Interest(
        "Acción social",
        "subvenciones a entidades sin ánimo de lucro para proyectos de acción social, inclusión e igualdad",
        by_beneficiary={
            "persona_fisica": "ayudas sociales de emergencia para personas y familias en situación de vulnerabilidad",
        },
    ),
    "cultura": Interest(
        "Cultura",
        "ayudas y subvenciones para proyectos culturales, artes escénicas, música y festivales",
        by_beneficiary={
            "asociacion": (
                "subvenciones a asociaciones para actividades y proyectos culturales, artes escénicas, "
                "música y festivales"
            ),
        },
    ),
    "deporte": Interest(
        "Deporte",
        "subvenciones a clubes y entidades deportivas para actividades y eventos deportivos",
        by_beneficiary={"persona_fisica": "becas y ayudas a deportistas para competiciones deportivas"},
    ),
    "medio_ambiente": Interest(
        "Energía y medio ambiente",
        "ayudas para autoconsumo con energías renovables, eficiencia energética y protección del medio ambiente",
    ),
    "agricultura": Interest(
        "Agricultura y medio rural",
        "ayudas al sector agrario y ganadero y al desarrollo rural",
    ),
}

InterestId = Literal[
    "educacion", "movilidad", "investigacion", "emprender", "empleo", "innovacion", "vivienda",
    "familia", "social", "cultura", "deporte", "medio_ambiente", "agricultura",
]  # fmt: skip


def query_for(interest_id: str, beneficiary: str | None, age_range: str | None) -> str:
    """The search of one interest for this profile: by who applies first, then young or not."""
    interest = INTERESTS[interest_id]
    if beneficiary in interest.by_beneficiary:
        return interest.by_beneficiary[beneficiary]
    if interest.young and age_range in YOUNG and beneficiary in (None, "persona_fisica"):
        return interest.young
    return interest.query


@dataclass
class Pick:
    """A recommended grant: its best hit and every interest that found it."""

    hit: search.Hit
    interests: list[str]


def take_in_turns(
    hits_by_interest: dict[str, list[search.Hit]], variant_keys: dict[str, str | None], limit: int
) -> list[Pick]:
    """One result of each interest in turn (in the order of the profile), skipping grants already
    taken and near-identical ones (task 4.6). A grant found by several interests says so."""
    picks: dict[str, Pick] = {}  # by code, in the order taken
    taken_keys: set[str] = set()
    queues = {i: list(hits) for i, hits in hits_by_interest.items()}
    while len(picks) < limit and any(queues.values()):
        for queue in queues.values():
            while queue:
                hit = queue.pop(0)
                key = variant_keys.get(hit.bdns_code)
                if hit.bdns_code in picks or (key is not None and key in taken_keys):
                    continue
                picks[hit.bdns_code] = Pick(hit, [])
                if key is not None:
                    taken_keys.add(key)
                break
            if len(picks) >= limit:
                break
    for interest, hits in hits_by_interest.items():  # also the interests that found it later
        for hit in hits:
            if hit.bdns_code in picks:
                picks[hit.bdns_code].interests.append(interest)
    order = list(hits_by_interest)
    for pick in picks.values():
        pick.interests.sort(key=order.index)
    return list(picks.values())


def reason(interests: list[str], grant_region: str | None, profile_region: str | None) -> str:
    """Why it is recommended, in Spanish, e.g. "Por tu interés en Cultura · De ámbito estatal"."""
    labels = [INTERESTS[i].label for i in interests]
    text = "Por tu interés en " + (" y ".join([", ".join(labels[:-1]), labels[-1]]) if len(labels) > 1 else labels[0])
    if grant_region == NATIONAL:
        text += " · De ámbito estatal"
    elif profile_region and grant_region == profile_region:
        text += f" · En {grant_region}"
    return text


def search_interests(
    qdrant: QdrantClient,
    embedder: Embedder,
    *,
    interests: list[str],
    region: str | None,
    beneficiary: str | None,
    age_range: str | None,
    exclude_codes: list[str],
    min_score: float,
) -> tuple[dict[str, str], dict[str, list[search.Hit]]]:
    """The query of each interest and its hits at or above the minimum score, open or no date."""
    filters = search.Filters(
        region=region or NATIONAL,  # no region: only grants of the State (module docstring)
        beneficiary=beneficiary,
        deadline_after=date.today(),
        exclude_codes=exclude_codes,
    )
    queries = {i: query_for(i, beneficiary, age_range) for i in interests}
    vectors = embedder.encode(list(queries.values()))
    hits = {
        i: [h for h in search.search_chunks(qdrant, vector, filters, PER_INTEREST) if h.score >= min_score]
        for i, vector in zip(queries, vectors, strict=True)
    }
    return queries, hits
