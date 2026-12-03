"""Tests for POST /assistant/chat (task 3.5): retrieval from ONE grant, the prompt rules, the
fragments in the answer, streaming, and the errors. A fake LLM, no Ollama."""

import json

import pytest
from app import assistant, db, search
from app.main import app
from fastapi.testclient import TestClient

from common.llm.prompts import ANSWER_SYSTEM, NOT_SPECIFIED, answer_user_message
from common.llm.provider import Completion, LLMConfigError, LLMProvider, LLMUnavailable
from tests.test_search import FakeEmbedder, qdrant  # noqa: F401  (qdrant is a fixture)

GRANTS = {
    "100": {"bdns_code": "100", "title": "Becas Erasmus", "text_source": "extract", "source_url": "https://bdns/100"},
    "200": {"bdns_code": "200", "title": "Becas", "text_source": "pdf", "source_url": "https://bdns/200"},
    "300": {"bdns_code": "300", "title": "Solo campos", "text_source": "fields", "source_url": "https://bdns/300"},
}


class FakeLLM(LLMProvider):
    name = "fake"

    def __init__(self, pieces=("</think>\n\n", "Según el texto, ", "hay que estar matriculado [1]."), down=False):
        super().__init__("model")
        self.pieces, self.down, self.calls = pieces, down, []

    def complete(self, system, user, max_tokens):
        self.calls.append((system, user))
        if self.down:
            raise LLMUnavailable("Ollama not reachable")
        return Completion("".join(self.pieces))

    def stream(self, system, user, max_tokens):
        self.calls.append((system, user))
        if self.down:
            raise LLMUnavailable("Ollama not reachable")
        yield from self.pieces


@pytest.fixture
def client(qdrant, monkeypatch):  # noqa: F811
    llm = FakeLLM()
    app.dependency_overrides[search.get_qdrant] = lambda: qdrant
    app.dependency_overrides[search.get_embedder] = FakeEmbedder
    app.dependency_overrides[db.get_conn] = lambda: None
    monkeypatch.setattr(db, "load_assistant_grant", lambda conn, code: GRANTS.get(code))
    monkeypatch.setattr(assistant, "get_llm", lambda: llm)
    yield TestClient(app), llm
    app.dependency_overrides.clear()


def ask(http, code="100", question="¿Pueden pedirla los estudiantes de Erasmus?", **params):
    return http.post("/assistant/chat", params=params, json={"bdns_code": code, "question": question})


def test_answers_with_the_fragments_of_that_grant_only(client):
    http, llm = client
    res = ask(http)
    assert res.status_code == 200
    body = res.json()
    assert body["answer"] == "Según el texto, hay que estar matriculado [1]."  # no stray </think>
    # Grant 100 has two chunks (test_search.CHUNKS); no chunk of another grant gets in.
    assert [f["text"] for f in body["fragments"]] == ["Texto 100-1", "Texto 100-0"]
    assert [f["number"] for f in body["fragments"]] == [1, 2]
    assert body["source_url"] == "https://bdns/100"
    assert body["disclaimer"].startswith("Orientación, no asesoramiento legal")
    assert body["model"] == "fake:model"


def test_the_prompt_gives_the_rules_and_the_numbered_fragments():
    assert NOT_SPECIFIED == "La convocatoria no lo especifica."
    assert f'"{NOT_SPECIFIED}"' in ANSWER_SYSTEM
    assert "solo con la información de los fragmentos" in ANSWER_SYSTEM
    assert "Nunca digas si la persona cumple o no los requisitos" in ANSWER_SYSTEM
    message = answer_user_message("¿Edad máxima?", ["primero", "segundo"], "Becas")
    assert message.startswith("Convocatoria: Becas")
    assert '[1]\n"""\nprimero\n"""' in message and '[2]\n"""\nsegundo\n"""' in message
    assert "Pregunta: ¿Edad máxima?" + chr(10) * 2 + "Recuerda:" in message
    assert "No digas si la persona cumple" in message


def test_streams_start_deltas_and_done(client):
    http, llm = client
    res = ask(http, stream="true")
    assert res.headers["content-type"].startswith("application/x-ndjson")
    events = [json.loads(line) for line in res.text.splitlines()]
    assert events[0]["type"] == "start"
    assert [f["text"] for f in events[0]["fragments"]] == ["Texto 100-1", "Texto 100-0"]
    assert [e["text"] for e in events if e["type"] == "delta"] == ["Según el texto, ", "hay que estar matriculado [1]."]
    assert events[-1] == {"type": "done", "answer": "Según el texto, hay que estar matriculado [1]."}
    system, user = llm.calls[0]
    assert system == ANSWER_SYSTEM and "Texto 100-1" in user and "Texto 300" not in user


def test_an_unreachable_llm_ends_the_stream_with_an_error(client):
    http, llm = client
    llm.down = True
    events = [json.loads(line) for line in ask(http, stream="true").text.splitlines()]
    assert events[0]["type"] == "start"
    assert events[-1]["type"] == "error" and events[-1]["code"] == "ASSISTANT_UNAVAILABLE"


def test_only_grants_with_an_official_text(client):
    http, _ = client
    assert ask(http, code="200").status_code == 200  # text of the PDF
    res = ask(http, code="300")
    assert res.status_code == 409
    assert res.json()["error"]["code"] == "NO_TEXT"
    missing = ask(http, code="999")
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "NOT_FOUND"


def test_without_an_llm_the_assistant_is_disabled(client, monkeypatch):
    # LLM_PROVIDER=none: a code of its own, so the client does not say "try again later"
    http, _ = client
    monkeypatch.setattr(assistant, "get_llm", lambda: None)
    res = ask(http)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "ASSISTANT_DISABLED"


def test_an_llm_without_its_api_key_counts_as_disabled(client, monkeypatch):
    # LLM_PROVIDER=gemini without GEMINI_API_KEY: the same as none, not a 500
    http, _ = client
    monkeypatch.setattr(assistant, "get_llm", lambda: (_ for _ in ()).throw(LLMConfigError("needs GEMINI_API_KEY")))
    assert assistant.llm_enabled() is False
    res = ask(http)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "ASSISTANT_DISABLED"


@pytest.mark.parametrize(
    "body", [{"bdns_code": "abc", "question": "¿Pueden pedirla?"}, {"bdns_code": "100", "question": "¿?"}]
)
def test_invalid_bodies(client, body):
    http, _ = client
    res = http.post("/assistant/chat", json=body)
    assert res.status_code == 422 and res.json()["error"]["code"] == "VALIDATION_ERROR"


def test_the_first_chunk_with_the_header_is_always_given():
    from qdrant_client import QdrantClient
    from qdrant_client import models as qm

    client = QdrantClient(":memory:")
    client.create_collection(search.COLLECTION, vectors_config=qm.VectorParams(size=3, distance=qm.Distance.COSINE))
    # Grant 700: chunk 0 (the header) points away from the question; chunks 1-7 are close to it.
    vectors = [[0.0, 0.0, 1.0]] + [[1.0, 0.1 * i, 0.0] for i in range(1, 8)]
    client.upsert(
        search.COLLECTION,
        points=[
            qm.PointStruct(id=i, vector=v, payload={"grant_id": "700", "chunk_index": i, "chunk_text": f"Trozo {i}"})
            for i, v in enumerate(vectors)
        ],
    )
    fragments = assistant.retrieve(client, [1.0, 0.0, 0.0], "700")
    assert len(fragments) == assistant.FRAGMENTS
    assert [f.chunk_index for f in fragments][-1] == 0  # the header, last: the best ones keep [1]...
    assert [f.number for f in fragments] == list(range(1, assistant.FRAGMENTS + 1))


# ---------- warm-up of the local model at start-up (search-service lifespan) ----------


class WarmUpLLM(FakeLLM):
    def __init__(self, failures=0, loads=True):
        super().__init__()
        self.failures, self.loads, self.tries = failures, loads, 0

    def warm_up(self):
        self.tries += 1
        if self.tries <= self.failures:
            raise LLMUnavailable("Ollama is starting")
        return self.loads


def test_warm_up_retries_while_ollama_starts(monkeypatch):
    from app.main import warm_up_llm

    llm = WarmUpLLM(failures=2)
    monkeypatch.setattr(assistant, "get_llm", lambda: llm)
    assert warm_up_llm(attempts=5, wait=0) is True
    assert llm.tries == 3


def test_warm_up_gives_up_quietly_and_skips_api_providers(monkeypatch):
    from app.main import warm_up_llm

    down = WarmUpLLM(failures=99)
    monkeypatch.setattr(assistant, "get_llm", lambda: down)
    assert warm_up_llm(attempts=3, wait=0) is False
    assert down.tries == 3

    api = WarmUpLLM(loads=False)  # Gemini or Claude: nothing to load
    monkeypatch.setattr(assistant, "get_llm", lambda: api)
    assert warm_up_llm(attempts=3, wait=0) is False
    assert api.tries == 1

    monkeypatch.setattr(assistant, "get_llm", lambda: None)  # LLM_PROVIDER=none
    assert warm_up_llm(attempts=3, wait=0) is False


# Demo rehearsal, 3 Dec (936415, "¿Cumplo los requisitos?"): the requirements with citations, then a
# closing "La convocatoria no lo especifica." that contradicts them. It is cut, also when streamed.
REHEARSAL = (
    "</think>\n\n",
    "Pueden pedirla los padres, madres o tutores legales de alumnos del centro [1]. ",
    "Hay que presentar la solicitud, el DNI y las facturas [2][3]. La conv",
    "ocatoria no lo especifica.",
)
REHEARSAL_ANSWER = (
    "Pueden pedirla los padres, madres o tutores legales de alumnos del centro [1]. "
    "Hay que presentar la solicitud, el DNI y las facturas [2][3]."
)


@pytest.mark.parametrize("stream", ["false", "true"])
def test_a_closing_not_specified_after_citations_is_removed(client, stream):
    http, llm = client
    llm.pieces = REHEARSAL
    res = ask(http, question="¿Cumplo los requisitos?", stream=stream)
    if stream == "false":
        assert res.json()["answer"] == REHEARSAL_ANSWER
        return
    events = [json.loads(line) for line in res.text.splitlines()]
    deltas = "".join(e["text"] for e in events if e["type"] == "delta")
    assert NOT_SPECIFIED not in deltas  # never shown, not even for a moment
    assert deltas.strip() == REHEARSAL_ANSWER
    assert events[-1] == {"type": "done", "answer": REHEARSAL_ANSWER}


def test_an_answer_that_only_says_not_specified_keeps_it(client):
    http, llm = client
    llm.pieces = ("La convocatoria no lo especifica.",)
    assert ask(http).json()["answer"] == NOT_SPECIFIED
    events = [json.loads(line) for line in ask(http, stream="true").text.splitlines()]
    assert events[-1]["answer"] == NOT_SPECIFIED
