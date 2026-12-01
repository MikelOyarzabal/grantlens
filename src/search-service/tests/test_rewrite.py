"""Tests for query rewriting in /grants/search (task 3.6), with a fake LLM: no Ollama.

The fake embedder (tests/test_search.py) maps "erasmus" to the vector of the Erasmus grants
(score ~1.0) and any text without a known topic to a vector that matches nothing (score 0)."""

import pytest
from app import db, rewrite, search
from app.main import app
from fastapi.testclient import TestClient

from common.llm.provider import LLMProvider, LLMUnavailable
from tests.test_search import GRANTS, FakeEmbedder, qdrant  # noqa: F401  (qdrant is a fixture)


class FakeLLM(LLMProvider):
    name = "fake"

    def __init__(self, answer="becas erasmus", down=False):
        super().__init__("model")
        self.answer, self.down, self.calls = answer, down, []

    def complete(self, system, user, max_tokens):
        raise AssertionError("not used")

    def rewrite_query(self, query):
        self.calls.append(query)
        if self.down:
            raise LLMUnavailable("Ollama not reachable")
        return self.answer


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


@pytest.fixture
def setup(qdrant, monkeypatch):  # noqa: F811
    state = {"rewriter": rewrite.Rewriter(FakeLLM())}
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    app.dependency_overrides[rewrite.get_query_rewriter] = lambda: state["rewriter"]
    monkeypatch.setattr(db, "cancelled_codes", lambda conn: [])
    monkeypatch.setattr(db, "load_grants", lambda conn, codes: {c: GRANTS[c] for c in codes if c in GRANTS})
    yield TestClient(app), state
    app.dependency_overrides.clear()


def search_for(http, q, **params):
    return http.get("/grants/search", params={"q": q, **params}).json()


def test_a_weak_search_is_run_again_with_the_rewritten_query(setup):
    http, state = setup
    body = search_for(http, "quiero irme fuera a estudiar")  # scores 0: weak
    assert body["rewritten_query"] == "becas erasmus"
    assert body["results"][0]["bdns_code"] == "100" and body["approximate_available"] is False
    assert state["rewriter"].llm.calls == ["quiero irme fuera a estudiar"]


def test_a_search_that_already_works_never_calls_the_llm(setup):
    http, state = setup
    body = search_for(http, "becas erasmus")  # scores ~1.0
    assert body["rewritten_query"] is None and body["results"][0]["bdns_code"] == "100"
    assert state["rewriter"].llm.calls == []


def test_the_rewritten_search_is_only_used_if_it_scores_higher(setup):
    http, state = setup
    state["rewriter"] = rewrite.Rewriter(FakeLLM(answer="otra cosa sin tema"))  # also scores 0
    body = search_for(http, "quiero irme fuera a estudiar")
    assert body["rewritten_query"] is None
    assert body["approximate_available"] is True  # the same answer as without rewriting


def test_with_the_llm_down_the_search_answers_as_without_rewriting_and_pauses(setup):
    http, state = setup
    clock = Clock()
    state["rewriter"] = rewrite.Rewriter(FakeLLM(down=True), clock=clock)
    without = search_for(http, "quiero irme fuera a estudiar", rewrite="false")

    assert search_for(http, "quiero irme fuera a estudiar") == without
    assert search_for(http, "otra consulta floja") == {**without, "query": "otra consulta floja"}
    assert state["rewriter"].llm.calls == ["quiero irme fuera a estudiar"]  # paused after the failure

    clock.now += rewrite.PAUSE_AFTER_FAILURE + 1
    search_for(http, "otra consulta floja")
    assert len(state["rewriter"].llm.calls) == 2  # tries again after the pause


def test_rewrites_are_remembered(setup):
    http, state = setup
    search_for(http, "quiero irme fuera a estudiar")
    search_for(http, "Quiero  irme fuera a estudiar", limit=20)  # "Mostrar más": same query
    search_for(http, "quiero irme fuera a estudiar", approximate="true")
    assert len(state["rewriter"].llm.calls) == 1


def test_rewrite_false_searches_only_what_was_typed(setup):
    http, state = setup
    body = search_for(http, "quiero irme fuera a estudiar", rewrite="false")
    assert body["rewritten_query"] is None and body["approximate_available"] is True
    assert state["rewriter"].llm.calls == []


def test_an_unchanged_rewrite_is_not_searched_again():
    llm = FakeLLM(answer="Xqzwv  plutonio")
    assert rewrite.Rewriter(llm).rewrite("xqzwv plutonio") is None


def test_rewriting_is_off_unless_turned_on():
    # Evaluated and not adopted (docs/search-eval.md): off by default with every provider
    for provider in ("ollama", "gemini", "anthropic", "none", ""):
        assert rewrite.enabled({"LLM_PROVIDER": provider}) is False
    assert rewrite.enabled({"LLM_PROVIDER": "ollama", "QUERY_REWRITE": "false"}) is False
    assert rewrite.enabled({"LLM_PROVIDER": "ollama", "QUERY_REWRITE": "true"}) is True


def test_no_llm_means_no_rewrite():
    assert rewrite.Rewriter(None).rewrite("quiero montar un negocio") is None
