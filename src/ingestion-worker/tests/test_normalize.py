"""Tests for mapping BDNS details to grants rows, using real saved responses."""

import json
from datetime import date
from pathlib import Path

import pytest
from worker.normalize import (
    UPSERT_SQL,
    clean_title,
    compute_status,
    map_beneficiaries,
    map_region,
    strip_html,
    to_record,
)

FIXTURES = Path(__file__).parent / "fixtures"
COMPETITIVE = json.loads((FIXTURES / "bdns_detail_competitive.json").read_text(encoding="utf-8"))
DIRECT = json.loads((FIXTURES / "bdns_detail_direct.json").read_text(encoding="utf-8"))
TODAY = date(2026, 11, 11)


def regions(*names):
    return [{"descripcion": n} for n in names]


def test_competitive_grant_is_mapped():
    record = to_record(COMPETITIVE, today=TODAY)

    assert record.bdns_code == "939853"
    assert record.title.startswith("Resolución 1763/2026")
    assert record.region == "La Rioja"  # ES23 - LA RIOJA
    assert record.source_url == "https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/939853"
    assert record.max_amount_eur is None
    assert record.raw == COMPETITIVE  # original response kept, NUTS codes included
    assert record.issuing_body == "UNIVERSIDAD DE LA RIOJA"  # nivel3 is null -> nivel2


def test_deadline_text_and_status_when_bdns_gives_no_date():
    record = to_record(COMPETITIVE, today=TODAY)

    assert record.deadline is None
    assert record.deadline_text.startswith("15 días naturales")
    assert record.status == "unknown"


def test_full_text_is_the_extract_without_html():
    text = to_record(COMPETITIVE, today=TODAY).full_text

    assert text.startswith("Primero. Beneficiarios.")
    assert "<p>" not in text and "</p>" not in text


def test_grant_without_extract_has_no_full_text():
    record = to_record(DIRECT, today=TODAY)

    assert record.full_text is None
    assert record.issuing_body == "DIPUTACIÓN PROVINCIAL DE CÁCERES"
    assert record.budget_eur == 20000


def test_deadline_date_gives_open_or_closed():
    detail = {**DIRECT, "fechaFinSolicitud": "2026-11-30", "textFin": "30 de noviembre"}

    assert to_record(detail, today=TODAY).status == "open"
    assert to_record(detail, today=date(2026, 12, 1)).status == "closed"
    assert to_record(detail, today=TODAY).deadline_text is None  # only kept when there is no date


STATE = {"nivel1": "ESTADO", "nivel2": "MINISTERIO DE CULTURA"}


@pytest.mark.parametrize(
    "names, expected",
    [
        (["ES21 - PAÍS VASCO"], "País Vasco"),
        (["ES212 - Gipuzkoa"], "País Vasco"),  # province -> its community
        (["ES243 - Zaragoza"], "Aragón"),
        (["ES3 - COMUNIDAD DE MADRID"], "Comunidad de Madrid"),  # NUTS 1 with one community
        (["ES705 - Gran Canaria"], "Canarias"),
        (["ES - ESPAÑA "], "España"),
        (["ES2 - NORESTE"], None),  # NUTS 1 with several communities: not the whole State (29 Nov)
        (["XXXX - TODO EL MUNDO"], "España"),
        (["ES511 - Barcelona", "ES514 - Tarragona"], "Cataluña"),  # two provinces, one community
        (["ES511 - Barcelona", "ES30 - COMUNIDAD DE MADRID"], None),  # several communities (29 Nov)
        ([], "España"),
    ],
)
def test_map_region_of_state_grants(names, expected):
    assert map_region(regions(*names), STATE) == expected


def test_map_beneficiaries():
    types = [
        {"descripcion": "PERSONAS FÍSICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA"},
        {"descripcion": "PERSONAS JURÍDICAS QUE NO DESARROLLAN ACTIVIDAD ECONÓMICA"},
        {"descripcion": "PYME Y PERSONAS FÍSICAS QUE DESARROLLAN ACTIVIDAD ECONÓMICA"},
        {"descripcion": "GRAN EMPRESA"},
        {"descripcion": "SIN INFORMACION ESPECIFICA"},
    ]
    assert map_beneficiaries(types) == [
        "persona_fisica", "asociacion", "pyme_autonomo", "gran_empresa", "sin_especificar",
    ]  # fmt: skip


def test_strip_html_handles_entities_and_word_bullets():
    assert strip_html("<p>Plazo: 15&nbsp;d&iacute;as</p><p>&#61623; Requisito</p>") == ("Plazo: 15 días\n• Requisito")
    assert strip_html("") is None


def test_title_is_one_line_with_single_spaces():
    # 935394 arrives with a line break in the middle of its title.
    assert clean_title("BECAS DE APOYO\nA LA ESCOLARIZACIÓN, CURSO 2026/2027") == (
        "BECAS DE APOYO A LA ESCOLARIZACIÓN, CURSO 2026/2027"
    )
    assert clean_title("  SUBVENCIONES  PARA\r\n\tENTIDADES ") == "SUBVENCIONES PARA ENTIDADES"
    detail = {**COMPETITIVE, "descripcion": "Ayudas  al\nalquiler "}
    assert to_record(detail, today=TODAY).title == "Ayudas al alquiler"


def test_compute_status():
    assert compute_status(None, TODAY) == "unknown"
    assert compute_status(TODAY, TODAY) == "open"  # the last day still counts


def test_upsert_never_overwrites_ai_summary():
    assert "ON CONFLICT (bdns_code) DO UPDATE" in UPSERT_SQL
    assert "ai_summary" not in UPSERT_SQL


def test_communities_match_the_shared_region_list():
    from typing import get_args

    from worker.normalize import COMMUNITIES, NATIONAL

    from common.models import Region

    assert set(COMMUNITIES.values()) | {NATIONAL} == set(get_args(Region))


@pytest.mark.parametrize(
    "title, announcement, expected",
    [
        ("ANULADA VII CONCURSO DE DECORACIÓN DE FACHADAS NAVIDEÑAS", None, True),
        ("Convocatòria ANUL·LADA d'ajuts", None, True),
        (
            "Premios a la excelencia académica",
            "Extracto de la Resolución del Rectorado, por la que se deja sin efecto la convocatoria 2026SBV186",
            True,
        ),
        ("Becas de iniciación a la investigación", "Extracto de la Resolución por la que se convocan becas", False),
        ("Ayudas a la renovación de anuladoras de ruido", None, False),  # "anulad..." inside another word
    ],
)
def test_cancelled_grants(title, announcement, expected):
    anuncios = [{"titulo": announcement, "texto": "<p>siendo anuladas las restantes</p>"}] if announcement else []
    detail = {**COMPETITIVE, "descripcion": title, "anuncios": anuncios}
    record = to_record(detail, today=TODAY)
    assert (record.status == "cancelled") is expected


def test_refresh_statuses_never_reopens_a_cancelled_grant():
    from worker.normalize import REFRESH_STATUS_SQL

    assert "status <> 'cancelled'" in REFRESH_STATUS_SQL
