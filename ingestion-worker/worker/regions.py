"""Region of a grant: one autonomous community, 'España' for State grants, or None.

The BDNS gives the area of each call as NUTS codes (`regiones`). Many town councils and
universities give "ES - ESPAÑA" or "XXXX - TODO EL MUNDO" for a local call, so the NUTS codes
alone would tag them as national. The rule (decided on 18 Nov):

1. If the NUTS codes point to a single community, that community.
2. Otherwise, 'España' only if the issuing body is the State (`organo.nivel1 == 'ESTADO'`) and
   its NUTS codes do not name specific communities (29 Nov, `state_region`): a State grant for
   one community gets it (also with an "outside Europe" code), and one for several gets None.
3. Otherwise, the community of the issuing body:
   - AUTONOMICA: `nivel2` is the community ("REGIÓN DE MURCIA");
   - LOCAL: `nivel2` is a town council or a provincial council ("CABRA",
     "DIPUTACIÓN PROV. DE TOLEDO"), looked up in the BDNS catalog of local bodies;
   - LOCAL or OTROS by name: "UNIVERSIDAD DE ALICANTE" -> the place after the last "DE".
4. If none of this works, None: the grant only shows up in searches without a region filter.

The catalog of local bodies (`data/local_bodies.json`) comes from the BDNS endpoint
`/organos/agrupacion?idAdmon=L` (province -> bodies). Refresh it with:
    python -m worker.regions --update-catalog
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import unicodedata
from datetime import date
from pathlib import Path

log = logging.getLogger(__name__)

NATIONAL = "España"
CATALOG_PATH = Path(__file__).parent / "data" / "local_bodies.json"

# NUTS 2 code -> autonomous community. Province codes (ES212 = Gipuzkoa) start with
# their community's code (ES21 = País Vasco), so the first 4 characters are enough.
COMMUNITIES = {
    "ES11": "Galicia",
    "ES12": "Asturias",
    "ES13": "Cantabria",
    "ES21": "País Vasco",
    "ES22": "Navarra",
    "ES23": "La Rioja",
    "ES24": "Aragón",
    "ES30": "Comunidad de Madrid",
    "ES41": "Castilla y León",
    "ES42": "Castilla-La Mancha",
    "ES43": "Extremadura",
    "ES51": "Cataluña",
    "ES52": "Comunidad Valenciana",
    "ES53": "Islas Baleares",
    "ES61": "Andalucía",
    "ES62": "Región de Murcia",
    "ES63": "Ceuta",
    "ES64": "Melilla",
    "ES70": "Canarias",
}
# NUTS 1 codes that contain a single community. Any other NUTS 1 code (ES2 = Noreste...)
# covers several communities.
SINGLE_COMMUNITY_NUTS1 = {"ES3": "ES30", "ES7": "ES70"}

# Community names as the BDNS writes them (catalog /organos/agrupacion?idAdmon=A), plus
# a few common alternatives. Compared without accents, in upper case.
COMMUNITY_NAMES = {
    "ANDALUCIA": "Andalucía",
    "ARAGON": "Aragón",
    "CANARIAS": "Canarias",
    "CANTABRIA": "Cantabria",
    "CASTILLA Y LEON": "Castilla y León",
    "CASTILLA-LA MANCHA": "Castilla-La Mancha",
    "CASTILLA LA MANCHA": "Castilla-La Mancha",
    "CATALUNA": "Cataluña",
    "CATALUNYA": "Cataluña",
    "CIUDAD AUTONOMA DE CEUTA": "Ceuta",
    "CEUTA": "Ceuta",
    "CIUDAD AUTONOMA DE MELILLA": "Melilla",
    "MELILLA": "Melilla",
    "COMUNIDAD DE MADRID": "Comunidad de Madrid",
    "COMUNIDAD FORAL DE NAVARRA": "Navarra",
    "COMUNITAT VALENCIANA": "Comunidad Valenciana",
    "COMUNIDAD VALENCIANA": "Comunidad Valenciana",
    "EXTREMADURA": "Extremadura",
    "GALICIA": "Galicia",
    "ILLES BALEARS": "Islas Baleares",
    "ISLAS BALEARES": "Islas Baleares",
    "LA RIOJA": "La Rioja",
    "PAIS VASCO": "País Vasco",
    "EUSKADI": "País Vasco",
    "PRINCIPADO DE ASTURIAS": "Asturias",
    "REGION DE MURCIA": "Región de Murcia",
}

# INE province code (the first two digits of a local body's id) -> community.
PROVINCE_COMMUNITY = {
    "01": "País Vasco", "02": "Castilla-La Mancha", "03": "Comunidad Valenciana", "04": "Andalucía",
    "05": "Castilla y León", "06": "Extremadura", "07": "Islas Baleares", "08": "Cataluña",
    "09": "Castilla y León", "10": "Extremadura", "11": "Andalucía", "12": "Comunidad Valenciana",
    "13": "Castilla-La Mancha", "14": "Andalucía", "15": "Galicia", "16": "Castilla-La Mancha",
    "17": "Cataluña", "18": "Andalucía", "19": "Castilla-La Mancha", "20": "País Vasco",
    "21": "Andalucía", "22": "Aragón", "23": "Andalucía", "24": "Castilla y León",
    "25": "Cataluña", "26": "La Rioja", "27": "Galicia", "28": "Comunidad de Madrid",
    "29": "Andalucía", "30": "Región de Murcia", "31": "Navarra", "32": "Galicia",
    "33": "Asturias", "34": "Castilla y León", "35": "Canarias", "36": "Galicia",
    "37": "Castilla y León", "38": "Canarias", "39": "Cantabria", "40": "Castilla y León",
    "41": "Andalucía", "42": "Castilla y León", "43": "Cataluña", "44": "Aragón",
    "45": "Castilla-La Mancha", "46": "Comunidad Valenciana", "47": "Castilla y León", "48": "País Vasco",
    "49": "Castilla y León", "50": "Aragón", "51": "Ceuta", "52": "Melilla",
}  # fmt: skip


def plain(text: str) -> str:
    """Upper case, no accents, single spaces: 'València ' -> 'VALENCIA'."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper()
    return re.sub(r"\s+", " ", text).strip()


# ---------- NUTS codes ----------


def community_of(nuts: str) -> str | None:
    """'ES212 - Gipuzkoa' -> 'País Vasco'. None if it is not a single community."""
    code = nuts.split(" - ")[0].strip().upper()
    code = SINGLE_COMMUNITY_NUTS1.get(code, code)
    return COMMUNITIES.get(code[:4]) if len(code) >= 4 else None


def community_from_nuts(regions: list[dict]) -> str | None:
    communities = {community_of(r.get("descripcion") or "") for r in regions}
    if len(communities) == 1 and None not in communities:
        return communities.pop()
    return None


# ---------- issuing body ----------


def load_catalog(path: Path = CATALOG_PATH) -> dict:
    """{'bodies': {name: province code}, 'provinces': {name: province code}}, names in plain()."""
    if not path.exists():
        log.warning("No catalog of local bodies at %s; local grants may get no region", path)
        return {"bodies": {}, "provinces": {}}
    return json.loads(path.read_text(encoding="utf-8"))


_catalog: dict | None = None


def catalog() -> dict:
    global _catalog
    if _catalog is None:
        _catalog = load_catalog()
    return _catalog


def community_of_place(name: str, places: dict) -> str | None:
    """A community, province or local body name -> its community."""
    name = plain(name)
    if name in COMMUNITY_NAMES:
        return COMMUNITY_NAMES[name]
    code = places["provinces"].get(name) or places["bodies"].get(name)
    return PROVINCE_COMMUNITY.get(code) if code else None


def community_from_body(organo: dict, places: dict | None = None) -> str | None:
    places = places or catalog()
    level = plain(organo.get("nivel1") or "")
    name = organo.get("nivel2") or ""

    if level == "AUTONOMICA":
        return COMMUNITY_NAMES.get(plain(name))
    if level not in ("LOCAL", "OTROS"):
        return None
    if level == "LOCAL" and (community := community_of_place(name, places)):
        return community
    # "UNIVERSIDAD DE ALICANTE", "UNIVERSITAT POLITÈCNICA DE VALÈNCIA" -> the place at the end.
    tail = re.split(r"\b(?:DE|DEL)\b\s*|\bD'\s*", plain(name))[-1]
    return community_of_place(tail, places) if tail != plain(name) else None


def map_region(regions: list[dict], organo: dict | None = None, places: dict | None = None) -> str | None:
    """One autonomous community, 'España' (State grants only) or None (see the module docstring)."""
    if community := community_from_nuts(regions):
        return community
    organo = organo or {}
    if plain(organo.get("nivel1") or "") == "ESTADO":
        return state_region(regions)
    return community_from_body(organo, places)


# Whole-country NUTS codes: "ES - ESPAÑA" and "XXXX - TODO EL MUNDO".
WHOLE_COUNTRY = {"ES", "XXXX"}


def state_region(regions: list[dict]) -> str | None:
    """A State grant is national unless its NUTS codes name specific communities (29 Nov): the
    FP awards 936166 are only for Ceuta and Melilla (and the embassy in Morocco, "XXX"). One
    community -> that one; several -> None, because a grant has a single region."""
    codes = [(r.get("descripcion") or "").split(" - ")[0].strip().upper() for r in regions]
    spanish = [c for c in codes if c.startswith("ES")]  # "XXX": outside Europe, not a place in Spain
    if not spanish or WHOLE_COUNTRY & set(codes):
        return NATIONAL
    communities = {community_of(c) for c in spanish}
    if len(communities) == 1 and None not in communities:
        return communities.pop()
    return None  # several communities, or a NUTS 1 area (ES2 = Noreste) that covers several


# ---------- catalog refresh ----------


def build_catalog(tree: list[dict]) -> dict:
    """Turn /organos/agrupacion?idAdmon=L (province -> local bodies) into the lookup file.
    A body name found in two provinces (e.g. 'MIERES') is left out: it cannot be placed."""
    provinces: dict[str, str] = {}
    bodies: dict[str, str] = {}
    repeated: set[str] = set()
    for province in tree:
        code = str(province["id"]).zfill(2)
        for alias in province["descripcion"].split("/"):
            provinces[plain(alias)] = code
        for body in province.get("children") or []:
            name, body_code = plain(body["descripcion"]), str(body["id"])[:2]
            if name in bodies and bodies[name] != body_code:
                repeated.add(name)
            bodies[name] = body_code
    for name in repeated:
        del bodies[name]
    return {
        "source": "BDNS /organos/agrupacion?vpd=GE&idAdmon=L",
        "fetched": date.today().isoformat(),
        "provinces": dict(sorted(provinces.items())),
        "bodies": dict(sorted(bodies.items())),
    }


def main() -> None:
    from worker.bdns import client_from_env

    parser = argparse.ArgumentParser(description="Refresh the catalog of BDNS local bodies.")
    parser.add_argument("--update-catalog", action="store_true", required=True)
    parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    data = build_catalog(client_from_env().local_bodies())
    CATALOG_PATH.parent.mkdir(exist_ok=True)
    CATALOG_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    log.info("Saved %d provinces and %d local bodies to %s", len(data["provinces"]), len(data["bodies"]), CATALOG_PATH)


if __name__ == "__main__":
    main()
