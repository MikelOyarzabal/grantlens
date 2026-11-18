"""Client for the BDNS API (Base de Datos Nacional de Subvenciones).

Endpoints, parameters and quirks are documented in docs/architecture.md.
In short:

- GET /convocatorias/busqueda  -> paginated list (dates as DD/MM/YYYY, page starts at 0)
- GET /convocatorias?numConv=  -> full detail (HTTP 204 if the code does not exist)

The client is polite on purpose: at most one request per second, retries with
exponential backoff on temporary errors, and an on-disk cache of every response.

Try it:  python -m worker.bdns --days 7
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import time
import unicodedata
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import httpx

log = logging.getLogger(__name__)

DEFAULT_BASE_URL = "https://www.infosubvenciones.es/bdnstrans/api"
PAGE_SIZE = 1000
LIST_CACHE_TTL = 12 * 3600  # list pages change as new grants arrive
DETAIL_CACHE_TTL = 7 * 24 * 3600  # details rarely change...
# ...except that the official extract (anuncios) is usually added days after the grant
# appears, so a cached detail without an extract is fetched again after one day.
DETAIL_WITHOUT_EXTRACT_TTL = 24 * 3600
CATALOG_CACHE_TTL = 30 * 24 * 3600  # the catalog of local bodies almost never changes
DOCUMENT_CACHE_TTL = 365 * 24 * 3600  # a published document does not change (a new one gets a new id)
RETRY_STATUSES = {429, 500, 502, 503, 504}

# Titles of grants given directly to a named entity, which a user cannot apply for.
# Compared without accents and in upper case. Used only to skip detail calls; the
# final decision is made with `tipoConvocatoria` from the detail.
_DIRECT_GRANT_TITLE = re.compile(
    r"^(CONVENIO|SN |S\.N\.|ADENDA)|NOMINATIVA|CONCESION DIRECTA|SUBVENCION DIRECTA"
)


class BdnsError(Exception):
    """The BDNS API returned an error or could not be reached."""


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().upper()


def looks_like_direct_grant(title: str) -> bool:
    return bool(_DIRECT_GRANT_TITLE.search(_plain(title.strip())))


def is_competitive(detail: dict) -> bool:
    return (detail.get("tipoConvocatoria") or "").startswith("Concurrencia")


def has_extract(detail: dict | None) -> bool:
    return bool(detail) and any(a.get("texto") for a in detail.get("anuncios") or [])


def bdns_date(day: date) -> str:
    """The search endpoint only accepts DD/MM/YYYY (ISO dates give HTTP 400)."""
    return day.strftime("%d/%m/%Y")


@dataclass
class FetchStats:
    listed: int = 0
    skipped_by_title: int = 0
    not_found: int = 0
    not_competitive: int = 0
    failed: int = 0
    competitive: int = 0


class BdnsClient:
    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        cache_dir: Path | None = None,
        min_interval: float = 1.0,
        max_retries: int = 3,
        http: httpx.Client | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.http = http or httpx.Client(
            base_url=base_url,
            headers={"Accept": "application/json", "User-Agent": "GrantLens/0.1 (academic prototype)"},
            timeout=30,
        )
        self.cache_dir = cache_dir
        self.min_interval = min_interval
        self.max_retries = max_retries
        self.sleep = sleep
        self._last_request = 0.0
        self.stats = FetchStats()

    # ---------- public API ----------

    def search_page(self, date_from: date, date_to: date, page: int) -> dict:
        params = {
            "vpd": "GE",
            "fechaDesde": bdns_date(date_from),
            "fechaHasta": bdns_date(date_to),
            "page": page,
            "pageSize": PAGE_SIZE,
            "order": "numeroConvocatoria",
            "direccion": "desc",
        }
        cache_name = f"list-{date_from}-{date_to}-p{page}"
        data = self._get("/convocatorias/busqueda", params, cache_name, LIST_CACHE_TTL)
        if data is None:
            raise BdnsError("Empty response from /convocatorias/busqueda")
        return data

    def list_grants(self, date_from: date, date_to: date) -> Iterator[dict]:
        """Every list entry received between the two dates, following all pages."""
        page = 0
        while True:
            data = self.search_page(date_from, date_to, page)
            yield from data["content"]
            if data.get("last", True) or not data["content"]:
                return
            page += 1

    def get_detail(self, bdns_code: str) -> dict | None:
        """Full grant record, or None if the BDNS does not know the code."""
        params = {"vpd": "GE", "numConv": bdns_code}
        name = f"detail-{bdns_code}"
        hit, data = self._cache_read(name, DETAIL_CACHE_TTL)
        # Only competitive calls without an extract are worth asking for again:
        # direct grants are discarded anyway, and a 204 (unknown code) stays unknown.
        waiting_for_extract = data is not None and is_competitive(data) and not has_extract(data)
        if hit and (not waiting_for_extract or self._cache_age(name) < DETAIL_WITHOUT_EXTRACT_TTL):
            return data
        data = self._fetch("/convocatorias", params)
        self._cache_write(name, data)
        return data

    def local_bodies(self) -> list[dict]:
        """Catalog of local bodies as a tree: province (id = INE code) -> bodies. Used by regions.py."""
        params = {"vpd": "GE", "idAdmon": "L"}
        data = self._get("/organos/agrupacion", params, "organos-local", CATALOG_CACHE_TTL)
        if not data:
            raise BdnsError("Empty response from /organos/agrupacion")
        return data

    def document_text(self, document_id: int) -> str | None:
        """Text of one of a grant's documents (detail `documentos[].id`), or None if it has none.
        The extracted text is cached, not the PDF (about 1 GB for all the grants)."""
        from worker.pdf_text import extract_text

        name = f"doc-{document_id}"
        hit, data = self._cache_read(name, DOCUMENT_CACHE_TTL)
        if hit:
            return (data or {}).get("text")
        content = self._fetch("/convocatorias/documentos", {"idDocumento": document_id}, binary=True)
        text = extract_text(content) if content else None
        self._cache_write(name, {"text": text})
        return text

    def fetch_competitive_grants(self, days: int, today: date | None = None) -> Iterator[dict]:
        """Details of the competitive calls received in the last `days` days."""
        today = today or date.today()
        self.stats = FetchStats()
        seen: set[str] = set()

        for item in self.list_grants(today - timedelta(days=days), today):
            code = item["numeroConvocatoria"]
            if code in seen:  # pages can shift while new grants arrive
                continue
            seen.add(code)
            self.stats.listed += 1

            if looks_like_direct_grant(item.get("descripcion") or ""):
                self.stats.skipped_by_title += 1
                continue

            try:
                detail = self.get_detail(code)
            except BdnsError as exc:
                log.error("Skipping grant %s: %s", code, exc)
                self.stats.failed += 1
                continue

            if detail is None:
                self.stats.not_found += 1
            elif not is_competitive(detail):
                self.stats.not_competitive += 1
            else:
                self.stats.competitive += 1
                yield detail

        log.info("BDNS fetch finished: %s", self.stats)

    # ---------- HTTP with throttle, retries and cache ----------

    def _get(self, path: str, params: dict, cache_name: str, ttl: float) -> dict | None:
        hit, data = self._cache_read(cache_name, ttl)
        if hit:
            return data
        data = self._fetch(path, params)
        self._cache_write(cache_name, data)
        return data

    def _fetch(self, path: str, params: dict, binary: bool = False) -> dict | bytes | None:
        error = ""
        for attempt in range(1, self.max_retries + 1):
            self._throttle()
            try:
                res = self.http.get(path, params=params)
            except httpx.TransportError as exc:
                error = type(exc).__name__
            else:
                if res.status_code == 200:
                    return res.content if binary else res.json()
                if res.status_code == 204:
                    return None
                if res.status_code not in RETRY_STATUSES:
                    raise BdnsError(f"GET {path} returned HTTP {res.status_code}: {res.text[:200]}")
                error = f"HTTP {res.status_code}"

            if attempt < self.max_retries:
                wait = 2**attempt  # 2 s, 4 s, ...
                log.warning("GET %s failed (%s), retrying in %s s", path, error, wait)
                self.sleep(wait)

        raise BdnsError(f"GET {path} failed after {self.max_retries} attempts ({error})")

    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request
        if elapsed < self.min_interval:
            self.sleep(self.min_interval - elapsed)
        self._last_request = time.monotonic()

    def _cache_read(self, name: str, ttl: float) -> tuple[bool, dict | None]:
        if self.cache_dir is None:
            return False, None
        path = self.cache_dir / f"{name}.json"
        if not path.exists() or time.time() - path.stat().st_mtime > ttl:
            return False, None
        return True, json.loads(path.read_text(encoding="utf-8"))

    def _cache_age(self, name: str) -> float:
        return time.time() - (self.cache_dir / f"{name}.json").stat().st_mtime

    def _cache_write(self, name: str, data: dict | None) -> None:
        if self.cache_dir is None:
            return
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        (self.cache_dir / f"{name}.json").write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf-8"
        )


def client_from_env() -> BdnsClient:
    return BdnsClient(
        base_url=os.environ.get("BDNS_BASE_URL", DEFAULT_BASE_URL),
        cache_dir=Path(os.environ.get("BDNS_CACHE_DIR", ".cache/bdns")),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Download competitive calls from the BDNS.")
    parser.add_argument("--days", type=int, default=int(os.environ.get("INGEST_INITIAL_DAYS", 7)))
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    client = client_from_env()
    grants = list(client.fetch_competitive_grants(args.days))
    for grant in grants[:5]:
        print(grant["codigoBDNS"], grant["fechaFinSolicitud"], grant["descripcion"][:80])
    print(f"{len(grants)} competitive calls in the last {args.days} days. {client.stats}")


if __name__ == "__main__":
    main()
