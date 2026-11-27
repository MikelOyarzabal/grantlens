"""GraphQL and REST give the same results (task 4.7), checked on the real data through the gateway.

For the 10 test queries of search_eval.py (with their filters), each one also with
approximate=true, it sends the same search to GET /api/grants/search and to POST /api/graphql and
compares the answers field by field, in order. Also the detail of the first result of each query.

Run it from the repository root, with the stack up (it uses the public gateway, port 8080):
    search-service\\.venv\\Scripts\\python search-service/scripts/compare_graphql.py
"""

import importlib.util
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

BASE = "http://localhost:8080/api"

spec = importlib.util.spec_from_file_location("search_eval", Path(__file__).with_name("search_eval.py"))
search_eval = importlib.util.module_from_spec(spec)
spec.loader.exec_module(search_eval)

SEARCH = """query ($q: String!, $region: Region, $beneficiary: BeneficiaryType, $approximate: Boolean!) {
  searchGrants(q: $q, region: $region, beneficiary: $beneficiary, approximate: $approximate) {
    query minScore approximate approximateAvailable rewrittenQuery
    results { bdnsCode title issuingBody region deadline status score snippet hasSummary variantCount }
  }
}"""
DETAIL = """query ($code: String!) { grant(bdnsCode: $code) {
  bdnsCode title issuingBody region beneficiaryTypes budgetEur openDate deadline deadlineText status sourceUrl
  boeId purpose regulatoryBases regulatoryBasesUrl applicationUrl extract textSource aiSummary aiSummaryModel
  variants { bdnsCode title deadline status } } }"""


def camel(name):
    first, *rest = name.split("_")
    return first + "".join(p.title() for p in rest)


def enum_name(value):
    import re
    import unicodedata

    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9]+", "_", plain).strip("_").upper()


def rest(path, params=None):
    url = f"{BASE}{path}" + ("?" + urllib.parse.urlencode(params) if params else "")
    with urllib.request.urlopen(url) as res:
        return json.load(res)


def graphql(query, variables):
    body = json.dumps({"query": query, "variables": variables}).encode()
    req = urllib.request.Request(f"{BASE}/graphql", body, {"Content-Type": "application/json"})
    with urllib.request.urlopen(req) as res:
        answer = json.load(res)
    if "errors" in answer:
        raise SystemExit(f"GraphQL error: {answer['errors']}")
    return answer["data"]


def as_graphql(value):
    if isinstance(value, dict):
        return {camel(k): as_graphql(v) for k, v in value.items()}
    if isinstance(value, list):
        return [as_graphql(v) for v in value]
    return value


failures = 0
for qid, query, params, _ in search_eval.QUERIES:
    for approximate in (False, True):
        rest_body = rest("/grants/search", {"q": query, **params, **({"approximate": "true"} if approximate else {})})
        variables = {"q": query, "approximate": approximate}
        if "region" in params:
            variables["region"] = enum_name(params["region"])
        if "beneficiary" in params:
            variables["beneficiary"] = enum_name(params["beneficiary"])
        gql = graphql(SEARCH, variables)["searchGrants"]
        same = gql == as_graphql(rest_body)
        failures += not same
        codes = [r["bdns_code"] for r in rest_body["results"]]
        print(
            f"Q{qid:<2} approximate={approximate!s:5} {'same' if same else 'DIFFERENT'}  {len(codes)} results {codes[:5]}"
        )
    if codes:
        detail = as_graphql(
            {k: v for k, v in rest(f"/grants/{codes[0]}").items() if k not in ("ai_summary_at", "updated_at")}
        )
        same = graphql(DETAIL, {"code": codes[0]})["grant"] == detail
        failures += not same
        print(f"    detail {codes[0]}: {'same' if same else 'DIFFERENT'}")

print("\nAll the same" if not failures else f"\n{failures} DIFFERENT")
sys.exit(1 if failures else 0)
