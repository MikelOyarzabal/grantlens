"""The fixed list of interests of the profile ("Convocatorias para ti") and the search written by
hand for each one, in the words of an official call (no LLM).

Shared by search-service (app/recommend.py, the recommendations) and the ingestion worker
(worker/demo_data.py: the demo data keeps the best grants of every one of these searches).
The same ids are in users-service (src/schemas/common.js, INTERESTS) and the client (filters.ts).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

AgeRange = Literal["under_18", "18_25", "26_35", "36_50", "51_65", "over_65"]
YOUNG = {"under_18", "18_25", "26_35"}  # "jóvenes" in Spanish calls usually goes up to 30 or 35


@dataclass(frozen=True)
class Interest:
    label: str  # Spanish, as the client shows it
    query: str
    by_beneficiary: dict[str, str] = field(default_factory=dict)
    young: str | None = None  # for young individuals (persona_fisica or no type)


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


def all_queries() -> list[str]:
    """Every search of the list, with its variants (for the demo data)."""
    queries: list[str] = []
    for interest in INTERESTS.values():
        for query in [interest.query, *interest.by_beneficiary.values(), interest.young]:
            if query and query not in queries:
                queries.append(query)
    return queries
