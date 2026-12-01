"""Tests for the region rule: 'España' only for State grants; local ones placed by their body."""

import pytest
from worker import regions
from worker.regions import build_catalog, community_from_body, map_region

# A small piece of the real /organos/agrupacion?idAdmon=L tree.
TREE = [
    {"descripcion": "ALACANT / ALICANTE", "id": "03", "children": [
        {"descripcion": "DIPUTACIÓN PROV. DE ALICANTE", "id": "030000"},
        {"descripcion": "SANT JOAN D'ALACANT", "id": "031199"},
    ]},
    {"descripcion": "CÓRDOBA", "id": "14", "children": [{"descripcion": "CABRA", "id": "140139"}]},
    {"descripcion": "MADRID", "id": "28", "children": [
        {"descripcion": "SOTO DEL REAL", "id": "281437"},
    ]},
    {"descripcion": "ASTURIAS", "id": "33", "children": [{"descripcion": "MIERES", "id": "330377"}]},
    {"descripcion": "MURCIA", "id": "30", "children": [{"descripcion": "MIERES", "id": "300000"}]},
    {"descripcion": "SALAMANCA", "id": "37", "children": []},
    {"descripcion": "VALÈNCIA / VALENCIA", "id": "46", "children": []},
]  # fmt: skip
PLACES = build_catalog(TREE)

SPAIN = [{"descripcion": "ES - ESPAÑA "}]
WORLD = [{"descripcion": "XXXX - TODO EL MUNDO"}]


def body(level, name):
    return {"nivel1": level, "nivel2": name}


def test_catalog_keeps_province_aliases_and_drops_repeated_names():
    assert PLACES["provinces"]["ALICANTE"] == PLACES["provinces"]["ALACANT"] == "03"
    assert PLACES["bodies"]["CABRA"] == "14"
    assert "MIERES" not in PLACES["bodies"]  # in Asturias and in Murcia: cannot be placed


def test_state_grant_with_spain_or_world_is_national():
    assert map_region(SPAIN, body("ESTADO", "MINISTERIO DE CULTURA"), PLACES) == "España"
    assert map_region(WORLD, body("ESTADO", "CONSORCIO CASA ÁFRICA"), PLACES) == "España"


def test_state_grant_for_specific_communities_is_not_national():
    state = body("ESTADO", "MINISTERIO DE EDUCACIÓN, FORMACIÓN PROFESIONAL Y DEPORTES")
    outside = {"descripcion": "XXX - Regiones o países no europeos, no contemplados en NUTS"}
    ceuta, melilla = (
        {"descripcion": "ES63 - CIUDAD AUTONOMA DE CEUTA"},
        {"descripcion": "ES64 - CIUDAD AUTONOMA DE MELILLA"},
    )
    # 936166: FP awards for Ceuta, Melilla and the embassy in Morocco. Two places, one column.
    assert map_region([ceuta, melilla, outside], state) is None
    assert map_region([ceuta, outside], state) == "Ceuta"  # outside Europe is not a place in Spain
    assert map_region([{"descripcion": "ES2 - NORESTE"}], state) is None  # covers several
    assert map_region([outside], state) == "España"  # nothing in Spain named: as before
    assert map_region([], state) == "España"


def test_nuts_with_one_community_wins_over_the_body():
    assert map_region([{"descripcion": "ES21 - PAÍS VASCO"}], body("LOCAL", "CABRA"), PLACES) == "País Vasco"


@pytest.mark.parametrize(
    "organo, expected",
    [
        (body("LOCAL", "CABRA"), "Andalucía"),  # town council -> its province
        (body("LOCAL", "SOTO DEL REAL"), "Comunidad de Madrid"),
        (body("LOCAL", "DIPUTACIÓN PROV. DE ALICANTE"), "Comunidad Valenciana"),
        (body("AUTONOMICA", "REGIÓN DE MURCIA"), "Región de Murcia"),
        (body("AUTONOMICA", "PRINCIPADO DE ASTURIAS"), "Asturias"),
        (body("OTROS", "UNIVERSIDAD DE ALICANTE"), "Comunidad Valenciana"),  # place after "DE"
        (body("OTROS", "UNIVERSIDAD DE SALAMANCA"), "Castilla y León"),
        (body("OTROS", "UNIVERSITAT POLITÈCNICA DE VALÈNCIA"), "Comunidad Valenciana"),
        (body("OTROS", "UNIVERSIDAD INTERNACIONAL DE ANDALUCÍA"), "Andalucía"),  # community name
    ],
)
def test_local_and_regional_grants_tagged_spain_get_their_community(organo, expected):
    assert map_region(SPAIN, organo, PLACES) == expected
    assert map_region(WORLD, organo, PLACES) == expected


@pytest.mark.parametrize(
    "regions_, organo",
    [
        (SPAIN, body("LOCAL", "MIERES")),  # in two provinces
        (SPAIN, body("OTROS", "UNIVERSIDAD DE ALCALÁ")),  # "ALCALÁ" is not a known place
        (SPAIN, body("OTROS", "FUNDACIÓN BIODIVERSIDAD")),  # no place in the name
        (
            [{"descripcion": "ES300 - Madrid"}, {"descripcion": "ES424 - Guadalajara"}],
            body("OTROS", "UNIVERSIDAD DE ALCALÁ"),
        ),
        ([], {}),  # no data at all
    ],
)
def test_grants_that_cannot_be_placed_get_no_region(regions_, organo):
    assert map_region(regions_, organo, PLACES) is None


def test_name_parts_are_matched_as_whole_words():
    # "ZARAGOZA DEPORTE" must not be read as "...DE PORTE"; it is not in the catalog -> None.
    assert community_from_body(body("OTROS", "ZARAGOZA DEPORTE, S.A."), PLACES) is None


def test_the_real_catalog_is_in_the_repository():
    places = regions.load_catalog()
    assert len(places["bodies"]) > 2500
    assert regions.community_of_place("CABRA", places) == "Andalucía"
    assert regions.community_of_place("GETXO", places) == "País Vasco"
    assert regions.community_of_place("MOLAR, EL", places) is None  # same name in two provinces
    assert set(regions.PROVINCE_COMMUNITY.values()) == set(regions.COMMUNITIES.values())
