"""Tests for the BDNS client, using real responses saved in tests/fixtures/
and a fake HTTP server (httpx.MockTransport), so no network is needed."""

import json
from datetime import date
from pathlib import Path

import httpx
import pytest
from worker.bdns import BdnsClient, BdnsError, bdns_date, looks_like_direct_grant

FIXTURES = Path(__file__).parent / "fixtures"
COMPETITIVE = json.loads((FIXTURES / "bdns_detail_competitive.json").read_text(encoding="utf-8"))
DIRECT = json.loads((FIXTURES / "bdns_detail_direct.json").read_text(encoding="utf-8"))


def page(items, last=True):
    return {"content": items, "last": last, "totalElements": len(items)}


def item(code, title):
    return {"numeroConvocatoria": code, "descripcion": title, "fechaRecepcion": "2026-11-08"}


class FakeBdns:
    """Answers requests from a dict and records every request it receives."""

    def __init__(self, pages=None, details=None, failures=None):
        self.pages = pages or {}
        self.details = details or {}
        self.failures = failures or {}  # path -> list of status codes to return first
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        queued = self.failures.get(path)
        if queued:
            return httpx.Response(queued.pop(0))
        if path.endswith("/convocatorias/busqueda"):
            return httpx.Response(200, json=self.pages[int(request.url.params["page"])])
        code = request.url.params["numConv"]
        if code not in self.details:
            return httpx.Response(204)
        return httpx.Response(200, json=self.details[code])


def make_client(fake, cache_dir=None):
    http = httpx.Client(base_url="https://bdns.test/api", transport=httpx.MockTransport(fake))
    return BdnsClient(http=http, cache_dir=cache_dir, min_interval=0, sleep=lambda s: None)


def test_bdns_date_uses_day_month_year():
    assert bdns_date(date(2026, 11, 1)) == "01/11/2026"


@pytest.mark.parametrize(
    "title, expected",
    [
        ("SN a la Escuela Taurina Extremeña para financiar el proyecto", True),
        ("CONVENIO DE COLABORACIÓN ENTRE EL DEPARTAMENTO DE ...", True),
        ("SUBVENCIÓN NOMINATIVA A LA ASOCIACIÓN ARTEANAL", True),
        ("Resolución de concesión directa de una subvención a ...", True),
        ("Extracto de la Resolución por la que se convocan becas de iniciación a la investigación", False),
        ("Convocatoria de subvenciones en régimen de concurrencia competitiva", False),
    ],
)
def test_title_prefilter(title, expected):
    assert looks_like_direct_grant(title) is expected


def test_fetch_follows_pages_and_keeps_only_competitive_calls():
    fake = FakeBdns(
        pages={
            0: page(
                [item("939853", "Becas de iniciación a la investigación"), item("1", "SN a la Asociación X")],
                last=False,
            ),
            1: page([item("940617", "Ayudas a la tauromaquia"), item("404", "Ayudas que ya no existen")]),
        },
        details={"939853": COMPETITIVE, "940617": DIRECT},
    )
    client = make_client(fake)

    grants = list(client.fetch_competitive_grants(days=7, today=date(2026, 11, 9)))

    assert [g["codigoBDNS"] for g in grants] == ["939853"]
    assert client.stats.listed == 4
    assert client.stats.skipped_by_title == 1  # "SN a la ..." never asks for a detail
    assert client.stats.not_competitive == 1  # 940617 is a direct grant
    assert client.stats.not_found == 1  # 404 -> HTTP 204
    detail_codes = [r.url.params["numConv"] for r in fake.requests if "numConv" in r.url.params]
    assert "1" not in detail_codes

    first = fake.requests[0].url.params
    assert first["fechaDesde"] == "02/11/2026"
    assert first["fechaHasta"] == "09/11/2026"
    assert first["page"] == "0"


def test_retries_temporary_errors_then_succeeds():
    fake = FakeBdns(details={"939853": COMPETITIVE}, failures={"/api/convocatorias": [503, 503]})
    client = make_client(fake)

    assert client.get_detail("939853")["codigoBDNS"] == "939853"
    assert len(fake.requests) == 3


def test_gives_up_after_max_retries():
    fake = FakeBdns(failures={"/api/convocatorias": [503, 503, 503]})
    with pytest.raises(BdnsError, match="after 3 attempts"):
        make_client(fake).get_detail("939853")


def test_does_not_retry_client_errors():
    fake = FakeBdns(failures={"/api/convocatorias/busqueda": [400]})
    with pytest.raises(BdnsError, match="HTTP 400"):
        make_client(fake).search_page(date(2026, 11, 1), date(2026, 11, 8), 0)
    assert len(fake.requests) == 1


def test_cache_avoids_second_request(tmp_path):
    fake = FakeBdns(details={"939853": COMPETITIVE})
    make_client(fake, cache_dir=tmp_path).get_detail("939853")
    detail = make_client(fake, cache_dir=tmp_path).get_detail("939853")

    assert detail["codigoBDNS"] == "939853"
    assert len(fake.requests) == 1
    assert (tmp_path / "detail-939853.json").exists()


def test_only_competitive_details_without_extract_are_refetched_after_one_day(tmp_path):
    import os
    import time

    waiting = {**COMPETITIVE, "codigoBDNS": "111111", "anuncios": []}  # competitive, no extract yet
    fake = FakeBdns(details={"940617": DIRECT, "939853": COMPETITIVE, "111111": waiting})
    codes = ["940617", "939853", "111111"]  # direct / competitive with extract / waiting
    for code in codes:
        make_client(fake, cache_dir=tmp_path).get_detail(code)
    two_days_ago = time.time() - 2 * 24 * 3600
    for code in codes:
        os.utime(tmp_path / f"detail-{code}.json", (two_days_ago, two_days_ago))

    for code in codes:
        make_client(fake, cache_dir=tmp_path).get_detail(code)

    requested = [r.url.params["numConv"] for r in fake.requests]
    assert requested == codes + ["111111"]  # only the competitive call still waiting for its extract


def test_throttle_waits_between_requests():
    waits: list[float] = []
    fake = FakeBdns(details={"939853": COMPETITIVE})
    http = httpx.Client(base_url="https://bdns.test/api", transport=httpx.MockTransport(fake))
    client = BdnsClient(http=http, min_interval=1.0, sleep=waits.append)

    client.get_detail("939853")
    client.get_detail("939853")

    assert len(waits) == 1 and 0 < waits[0] <= 1.0
