"""Map BDNS grant details to rows of the grants table and save them.

- `to_record(detail)` turns one BDNS detail (see docs/architecture.md) into a GrantRecord.
- `save_grants(conn, records)` upserts them by bdns_code and counts new and updated grants.
- `refresh_statuses(conn)` recomputes open/closed/unknown, since grants close over time.
  'cancelled' is never changed by it.

Load the last week into grants-db:  python -m worker.normalize --days 7
Re-map the grants already stored (after changing the mapping):  python -m worker.normalize --from-db
"""

from __future__ import annotations

import argparse
import html
import logging
import os
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

import psycopg
from psycopg.types.json import Jsonb

from common.models import BeneficiaryType, GrantRecord, GrantStatus

log = logging.getLogger(__name__)

SOURCE_URL = "https://www.infosubvenciones.es/bdnstrans/GE/es/convocatoria/{code}"
NATIONAL = "España"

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
# covers several communities, so the grant is treated as national.
SINGLE_COMMUNITY_NUTS1 = {"ES3": "ES30", "ES7": "ES70"}

# BDNS beneficiary categories (catalog /beneficiarios), matched by their first words.
BENEFICIARY_TYPES: list[tuple[str, BeneficiaryType]] = [
    ("PERSONAS FISICAS QUE NO", "persona_fisica"),
    ("PERSONAS JURIDICAS QUE NO", "asociacion"),
    ("PYME", "pyme_autonomo"),
    ("GRAN EMPRESA", "gran_empresa"),
]


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper()


def _clean(text: str | None) -> str | None:
    text = (text or "").strip()
    return text or None


def _parse_date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def strip_html(text: str | None) -> str | None:
    """Turn the extract's HTML (only <p> tags in practice) into plain text."""
    if not text:
        return None
    text = re.sub(r"</p\s*>|<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    # Word's Wingdings bullets arrive as private-use characters, e.g. &#61623;
    text = re.sub(r"[-]", "•", text)
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    return _clean("\n".join(line for line in lines if line))


def community_of(nuts: str) -> str | None:
    """'ES212 - Gipuzkoa' -> 'País Vasco'. None if it is not a single community."""
    code = nuts.split(" - ")[0].strip().upper()
    code = SINGLE_COMMUNITY_NUTS1.get(code, code)
    return COMMUNITIES.get(code[:4]) if len(code) >= 4 else None


def map_region(regions: list[dict]) -> str:
    """One autonomous community, or 'España' if national, several, or unknown."""
    communities = {community_of(r.get("descripcion") or "") for r in regions}
    if len(communities) == 1 and None not in communities:
        return communities.pop()
    return NATIONAL


def map_beneficiaries(types: list[dict]) -> list[BeneficiaryType]:
    result: list[BeneficiaryType] = []
    for item in types:
        name = _plain(item.get("descripcion") or "")
        slug = next((s for prefix, s in BENEFICIARY_TYPES if name.startswith(prefix)), "sin_especificar")
        if slug not in result:
            result.append(slug)
    return result


# The BDNS has no "cancelled" field. A cancelled grant is renamed "ANULADA ..." (Catalan:
# "ANUL·LADA"), or gets an announcement that "deja sin efecto" / "anula" the call. Only titles
# are checked: extract texts say things like "siendo anuladas las restantes [solicitudes]".
_CANCELLED_TITLE = re.compile(r"\bANUL(L)?AD[AO]S?\b")
_CANCELLED_ANNOUNCEMENT = re.compile(r"DEJA(N)? SIN EFECTO|\bANULA\b|\bANULACION\b")


def is_cancelled(detail: dict) -> bool:
    if _CANCELLED_TITLE.search(_plain(detail.get("descripcion") or "")):
        return True
    return any(_CANCELLED_ANNOUNCEMENT.search(_plain(a.get("titulo") or "")) for a in detail.get("anuncios") or [])


def compute_status(deadline: date | None, today: date, cancelled: bool = False) -> GrantStatus:
    if cancelled:
        return "cancelled"
    if deadline is None:
        return "unknown"
    return "open" if deadline >= today else "closed"


def to_record(detail: dict, today: date | None = None) -> GrantRecord:
    today = today or date.today()
    code = str(detail["codigoBDNS"])
    organo = detail.get("organo") or {}
    anuncios = detail.get("anuncios") or []
    deadline = _parse_date(detail.get("fechaFinSolicitud"))

    extracts = [strip_html(a.get("texto")) for a in anuncios]
    boe_ids = [a["cve"].strip() for a in anuncios if (a.get("cve") or "").strip().startswith("BOE-")]

    return GrantRecord(
        bdns_code=code,
        title=detail["descripcion"].strip(),
        issuing_body=_clean(organo.get("nivel3")) or _clean(organo.get("nivel2")),
        region=map_region(detail.get("regiones") or []),
        beneficiary_types=map_beneficiaries(detail.get("tiposBeneficiarios") or []),
        budget_eur=detail.get("presupuestoTotal"),
        open_date=_parse_date(detail.get("fechaInicioSolicitud")),
        deadline=deadline,
        deadline_text=None if deadline else _clean(detail.get("textFin")),
        status=compute_status(deadline, today, is_cancelled(detail)),
        source_url=SOURCE_URL.format(code=code),
        boe_id=boe_ids[0] if boe_ids else None,
        full_text="\n\n".join(e for e in extracts if e) or None,
        raw=detail,
    )


# ---------- database ----------

COLUMNS = [
    "bdns_code", "title", "issuing_body", "region", "beneficiary_types", "budget_eur",
    "max_amount_eur", "open_date", "deadline", "deadline_text", "status", "source_url",
    "boe_id", "full_text", "raw",
]  # fmt: skip

# Insert new grants; update existing ones. The ai_summary columns are left untouched,
# so an existing summary is never lost when the BDNS record is reloaded.
UPSERT_SQL = f"""
INSERT INTO grants ({", ".join(COLUMNS)})
VALUES ({", ".join(f"%({c})s" for c in COLUMNS)})
ON CONFLICT (bdns_code) DO UPDATE SET
  {", ".join(f"{c} = EXCLUDED.{c}" for c in COLUMNS[1:])},
  updated_at = now()
RETURNING (xmax = 0) AS inserted
"""  # xmax = 0 only for a freshly inserted row (PostgreSQL detail), so it tells new from updated

REFRESH_STATUS_SQL = """
UPDATE grants SET status = CASE
    WHEN deadline IS NULL THEN 'unknown'
    WHEN deadline < %(today)s THEN 'closed'
    ELSE 'open'
  END
WHERE status <> 'cancelled' AND status <> CASE
    WHEN deadline IS NULL THEN 'unknown'
    WHEN deadline < %(today)s THEN 'closed'
    ELSE 'open'
  END
"""


@dataclass
class SaveStats:
    new: int = 0
    updated: int = 0

    @property
    def total(self) -> int:
        return self.new + self.updated


def save_grants(conn: psycopg.Connection, records: Iterable[GrantRecord]) -> SaveStats:
    # One transaction per grant: `records` is usually a generator that downloads
    # from the BDNS for minutes, and a failure halfway should keep what was saved.
    stats = SaveStats()
    for record in records:
        row = record.model_dump()
        row["raw"] = Jsonb(row["raw"])
        with conn.transaction():
            inserted = conn.execute(UPSERT_SQL, row).fetchone()[0]
        if inserted:
            stats.new += 1
        else:
            stats.updated += 1
    return stats


def refresh_statuses(conn: psycopg.Connection, today: date | None = None) -> int:
    with conn.transaction():
        cur = conn.execute(REFRESH_STATUS_SQL, {"today": today or date.today()})
        return cur.rowcount


def renormalize_stored(conn: psycopg.Connection) -> SaveStats:
    """Map again every grant from its stored BDNS response (grants.raw), without calling the BDNS."""
    raws = [row[0] for row in conn.execute("SELECT raw FROM grants ORDER BY bdns_code").fetchall()]
    return save_grants(conn, (to_record(raw) for raw in raws))


def main() -> None:
    from worker.bdns import client_from_env

    parser = argparse.ArgumentParser(description="Download BDNS grants and save them in grants-db.")
    parser.add_argument("--days", type=int, default=int(os.environ.get("INGEST_INITIAL_DAYS", 7)))
    parser.add_argument("--from-db", action="store_true", help="re-map the stored grants (no BDNS calls)")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)

    if args.from_db:
        with psycopg.connect(os.environ["GRANTS_DB_URL"]) as conn:
            saved = renormalize_stored(conn)
        log.info("Re-mapped %s stored grants", saved.total)
        return

    client = client_from_env()
    records = (to_record(d) for d in client.fetch_competitive_grants(args.days))
    with psycopg.connect(os.environ["GRANTS_DB_URL"]) as conn:
        saved = save_grants(conn, records)
        changed = refresh_statuses(conn)
    log.info("Saved %s; %s statuses changed. %s", saved, changed, client.stats)


if __name__ == "__main__":
    main()
