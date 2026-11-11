"""Data models shared by search-service and ingestion-worker."""

from datetime import date
from typing import Literal

from pydantic import BaseModel

GrantStatus = Literal["open", "closed", "unknown"]

# Values stored in grants.beneficiary_types (mapped from the 5 BDNS categories).
BeneficiaryType = Literal[
    "persona_fisica",  # individuals, students
    "asociacion",  # associations, foundations, non-profits
    "pyme_autonomo",  # SMEs and self-employed
    "gran_empresa",  # large companies
    "sin_especificar",  # BDNS: "SIN INFORMACION ESPECIFICA"
]


class GrantRecord(BaseModel):
    """One row of the grants table, as written by the ingestion worker."""

    bdns_code: str
    title: str
    issuing_body: str | None = None
    region: str  # an autonomous community or "España"
    beneficiary_types: list[BeneficiaryType] = []
    budget_eur: float | None = None
    max_amount_eur: float | None = None  # always None: the BDNS does not provide it
    open_date: date | None = None
    deadline: date | None = None
    deadline_text: str | None = None
    status: GrantStatus = "unknown"
    source_url: str
    boe_id: str | None = None
    full_text: str | None = None
    raw: dict
