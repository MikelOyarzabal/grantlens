"""Tests for the LLM adapter (common/llm): prompts, answer clean-up, providers and settings.
No real LLM is called: the HTTP providers get a fake transport, Claude a fake SDK client."""

import json
from datetime import date
from types import SimpleNamespace

import httpx
import pytest

from common.llm.gemini import GeminiProvider
from common.llm.ollama import OllamaProvider
from common.llm.prompts import (
    ANSWER_SYSTEM,
    MAX_TEXT_CHARS,
    NOT_SPECIFIED,
    GrantText,
    MalformedSummary,
    TrailingNotSpecifiedFilter,
    clean_summary,
    cut_text,
    drop_trailing_not_specified,
    summary_user_message,
)
from common.llm.provider import (
    LLMConfigError,
    LLMError,
    LLMUnavailable,
    model_for,
    provider_from_env,
)

GOOD = """- Qué es: Ayudas para estudiar en el extranjero.
- Para quién: Estudiantes de grado.
- Cuánto: 300 € al mes.
- Plazo: Hasta el 15/12/2026.
- Requisitos clave: Estar matriculado; nivel B2 de idioma."""

GRANT = GrantText(
    bdns_code="942109",
    title="Becas Erasmus+ 2026-2027",
    text="Primero. Beneficiarios: estudiantes de grado.",
    issuing_body="Universidad del País Vasco",
    region="País Vasco",
    deadline=date(2026, 12, 15),
    budget_eur=600000,
)


def test_the_message_has_the_fields_and_the_official_text():
    message = summary_user_message(GRANT)
    assert "- Título: Becas Erasmus+ 2026-2027" in message
    assert "- Fin del plazo de solicitud: 15/12/2026" in message
    assert "- Presupuesto total: 600.000 €" in message
    assert "Primero. Beneficiarios: estudiantes de grado." in message
    assert "recortado" not in message


def test_missing_fields_say_no_especificado_and_the_text_deadline_is_used():
    grant = GrantText(bdns_code="1", title="X", text="Texto", deadline_text="15 días hábiles")
    message = summary_user_message(grant)
    assert "- Fin del plazo de solicitud: 15 días hábiles" in message
    assert "- Órgano convocante: no especificado" in message
    assert "- Presupuesto total: no especificado" in message


def test_long_texts_are_cut_between_words_and_the_model_is_told():
    text = "palabra " * 5000
    cut, was_cut = cut_text(text)
    assert was_cut and len(cut) <= MAX_TEXT_CHARS and cut.endswith("palabra")
    grant = GrantText(bdns_code="1", title="X", text=text)
    assert "se ha recortado" in summary_user_message(grant)


def test_clean_summary_keeps_the_five_bullets_in_order():
    messy = "Aquí tienes el resumen:\n\n" + GOOD.replace("- Cuánto", "* **Cuánto**").replace("Qué es:", "**Qué es:**")
    assert clean_summary(messy) == GOOD
    assert clean_summary("<think>razono</think>\n" + GOOD) == GOOD


def test_reasoning_that_leaks_into_the_answer_is_removed():
    # Reasoning that even imitates the labels must not end up in the summary.
    reasoning = "<think>\nVeamos. Plazo: creo que es en enero.\nCuánto: no lo sé.\n</think>\n"
    assert clean_summary(reasoning + GOOD) == GOOD
    assert clean_summary(GOOD.replace("- Cuánto", "<THINK>dudo</THINK>\n- Cuánto")) == GOOD
    assert clean_summary("Plazo: mal</think>\n" + GOOD) == GOOD  # only the closing tag left
    # A block never closed (the answer was cut while reasoning): nothing usable after it.
    with pytest.raises(MalformedSummary):
        clean_summary("<think>\nQué es: algo\nPara quién: alguien")


def test_five_lines_without_labels_are_taken_in_order():
    # Real answer of qwen3:8b for grant 940858 (labels missing, a stray </think> first).
    raw = (
        "</think>\n\nAyudas para financiar doctorados con mención industrial.  \n"
        "Estudiantes matriculados en doctorados con mención industrial.  \n"
        "Importe por beneficiario: 300 € anuales.  \n"
        "Plazo: 10 días hábiles desde la publicación en el DOGV.  \n"
        "Requisitos clave: estar matriculado en un doctorado con mención industrial."
    )
    assert clean_summary(raw) == (
        "- Qué es: Ayudas para financiar doctorados con mención industrial.\n"
        "- Para quién: Estudiantes matriculados en doctorados con mención industrial.\n"
        "- Cuánto: Importe por beneficiario: 300 € anuales.\n"
        "- Plazo: 10 días hábiles desde la publicación en el DOGV.\n"
        "- Requisitos clave: estar matriculado en un doctorado con mención industrial."
    )


def test_unlabeled_answers_with_other_than_five_lines_are_rejected():
    four = "Ayudas.\nEstudiantes.\n300 €.\nHasta el 1/12/2026."
    with pytest.raises(MalformedSummary, match="missing bullets"):
        clean_summary(four)
    with pytest.raises(MalformedSummary):
        clean_summary(four + "\nRequisitos.\nUna línea de más.")


def test_a_summary_without_all_bullets_is_rejected():
    with pytest.raises(MalformedSummary, match="Plazo"):
        clean_summary(GOOD.replace("- Plazo: Hasta el 15/12/2026.\n", ""))


def fake_http(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_ollama_sends_the_chat_request_without_thinking():
    seen = {}

    def handler(request):
        seen.update(url=str(request.url), body=json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": GOOD}, "prompt_eval_count": 900, "eval_count": 120})

    provider = OllamaProvider("qwen3:8b", "http://ollama:11434/", fake_http(handler))
    summary, completion = provider.summarize(GRANT)

    assert summary == GOOD
    assert (completion.input_tokens, completion.output_tokens) == (900, 120)
    assert seen["url"] == "http://ollama:11434/api/chat"
    assert seen["body"]["model"] == "qwen3:8b"
    assert seen["body"]["think"] is False and seen["body"]["stream"] is False
    assert seen["body"]["options"]["num_ctx"] == 8192
    assert [m["role"] for m in seen["body"]["messages"]] == ["system", "user"]
    assert seen["body"]["messages"][1]["content"].endswith("\n\n/no_think")  # Qwen3's switch
    assert provider.label == "ollama:qwen3:8b"


def test_ollama_keeps_the_model_loaded_for_the_configured_time():
    seen = []

    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": GOOD}})

    OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(handler)).summarize(GRANT)
    OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(handler), keep_alive="30m").summarize(GRANT)
    OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(handler), keep_alive="-1").summarize(GRANT)
    assert [body["keep_alive"] for body in seen] == ["1h", "30m", -1]  # numbers as numbers


def test_ollama_warm_up_runs_one_tiny_answer_like_a_real_question():
    seen = {}

    def handler(request):
        seen.update(url=str(request.url), body=json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": "Hola"}})

    assert OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(handler)).warm_up() is True
    assert seen["url"] == "http://ollama:11434/api/chat"
    body = seen["body"]
    # Same context size as the real requests, or the first question would load the model again
    assert body["options"]["num_ctx"] == 8192 and body["options"]["num_predict"] == 1
    assert body["messages"][0] == {"role": "system", "content": ANSWER_SYSTEM}  # reused from the cache
    assert body["keep_alive"] == "1h"

    missing = fake_http(lambda r: httpx.Response(404, json={"error": "model not found"}))
    with pytest.raises(LLMUnavailable, match="ollama pull"):
        OllamaProvider("qwen3:8b", "http://ollama:11434", missing).warm_up()


def test_api_providers_have_nothing_to_warm_up():
    assert GeminiProvider("gemini-3.5-flash-lite", "k", fake_http(lambda r: httpx.Response(500))).warm_up() is False


def test_the_no_think_switch_is_only_for_qwen3():
    seen = {}

    def handler(request):
        seen.update(body=json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": "hola"}})

    OllamaProvider("llama3.2:3b", "http://ollama:11434", fake_http(handler)).complete("s", "u", 10)
    assert seen["body"]["messages"][1]["content"] == "u"


def test_a_stray_closing_think_tag_from_qwen3_is_removed():
    # What qwen3:8b really answers with "/no_think": an empty reasoning block's closing tag.
    answer = "</think>\n\n" + GOOD
    provider = OllamaProvider(
        "qwen3:8b",
        "http://ollama:11434",
        fake_http(lambda r: httpx.Response(200, json={"message": {"content": answer}})),
    )
    summary, _ = provider.summarize(GRANT)
    assert summary == GOOD and "think" not in summary


def test_ollama_down_or_without_the_model_is_unavailable():
    def refused(request):
        raise httpx.ConnectError("refused")

    with pytest.raises(LLMUnavailable, match="not reachable"):
        OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(refused)).complete("s", "u", 10)
    missing = fake_http(lambda r: httpx.Response(404, json={"error": "model not found"}))
    with pytest.raises(LLMUnavailable, match="ollama pull qwen3:8b"):
        OllamaProvider("qwen3:8b", "http://ollama:11434", missing).complete("s", "u", 10)


def test_gemini_request_and_answer():
    seen = {}

    def handler(request):
        seen.update(url=str(request.url), key=request.headers["x-goog-api-key"], body=json.loads(request.content))
        return httpx.Response(200, json={
            "candidates": [{"finishReason": "STOP", "content": {"parts": [
                {"text": "pensando", "thought": True}, {"text": GOOD},
            ]}}],
            "usageMetadata": {"promptTokenCount": 800, "candidatesTokenCount": 100},
        })  # fmt: skip

    summary, completion = GeminiProvider("gemini-3.5-flash-lite", "k", fake_http(handler)).summarize(GRANT)
    assert summary == GOOD and completion.input_tokens == 800
    assert seen["url"].endswith("/v1beta/models/gemini-3.5-flash-lite:generateContent")
    assert seen["key"] == "k"
    assert seen["body"]["systemInstruction"]["parts"][0]["text"].startswith("Eres un asistente")


def test_gemini_blocked_answer_and_rate_limit():
    blocked = fake_http(lambda r: httpx.Response(200, json={"candidates": [{"finishReason": "SAFETY"}]}))
    with pytest.raises(LLMError, match="SAFETY"):
        GeminiProvider("m", "k", blocked).complete("s", "u", 10)
    limited = fake_http(lambda r: httpx.Response(429, json={"error": {}}))
    with pytest.raises(LLMUnavailable):
        GeminiProvider("m", "k", limited).complete("s", "u", 10)


class FakeClaude:
    def __init__(self, response):
        self.response, self.calls = response, []
        self.messages = self

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return self.response


def claude_response(text, stop_reason="end_turn"):
    return SimpleNamespace(
        stop_reason=stop_reason,
        stop_details=None,
        content=[SimpleNamespace(type="thinking", thinking=""), SimpleNamespace(type="text", text=text)],
        usage=SimpleNamespace(input_tokens=700, output_tokens=90),
    )


def test_anthropic_uses_the_sdk_with_low_effort():
    from common.llm.anthropic import AnthropicProvider

    fake = FakeClaude(claude_response(GOOD))
    summary, completion = AnthropicProvider("claude-haiku-5-5", "k", client=fake).summarize(GRANT)
    assert summary == GOOD and completion.output_tokens == 90
    call = fake.calls[0]
    assert call["model"] == "claude-haiku-5-5"
    assert call["output_config"] == {"effort": "low"}
    assert call["system"].startswith("Eres un asistente")


def test_anthropic_refusal_is_an_error():
    from common.llm.anthropic import AnthropicProvider

    fake = FakeClaude(claude_response("", stop_reason="refusal"))
    with pytest.raises(LLMError, match="declined"):
        AnthropicProvider("claude-haiku-5-5", "k", client=fake).complete("s", "u", 10)


def test_provider_from_env():
    assert provider_from_env({}) is None
    assert provider_from_env({"LLM_PROVIDER": "none"}) is None

    ollama = provider_from_env({"LLM_PROVIDER": "ollama"})
    assert (ollama.model, ollama.url) == ("qwen3:8b", "http://ollama:11434")
    host = provider_from_env(
        {"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b", "OLLAMA_URL": "http://host.docker.internal:11434"}
    )
    assert (host.model, host.url) == ("qwen3:4b", "http://host.docker.internal:11434")
    assert ollama.keep_alive == "1h"
    assert provider_from_env({"LLM_PROVIDER": "ollama", "OLLAMA_KEEP_ALIVE": "2h"}).keep_alive == "2h"

    assert provider_from_env({"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "k"}).model == "gemini-3.5-flash-lite"
    assert provider_from_env({"LLM_PROVIDER": "anthropic", "ANTHROPIC_API_KEY": "k"}).model == "claude-haiku-5-5"

    with pytest.raises(LLMConfigError, match="GEMINI_API_KEY"):
        provider_from_env({"LLM_PROVIDER": "gemini"})
    with pytest.raises(LLMConfigError, match="Unknown"):
        provider_from_env({"LLM_PROVIDER": "openai"})


@pytest.mark.parametrize(
    ("provider", "model", "used"),
    [
        # Empty: the provider's default
        ("gemini", "", "gemini-3.5-flash-lite"),
        ("anthropic", "  ", "claude-haiku-5-5"),
        ("ollama", "", "qwen3:8b"),
        # A model of the same provider is kept
        ("gemini", "gemini-3.6-flash", "gemini-3.6-flash"),
        ("gemini", "models/gemini-3.5-flash-lite", "models/gemini-3.5-flash-lite"),
        ("gemini", "gemma-3-27b-it", "gemma-3-27b-it"),
        ("anthropic", "claude-sonnet-5-5", "claude-sonnet-5-5"),
        ("ollama", "qwen3:4b", "qwen3:4b"),
        ("ollama", "llama3.2", "llama3.2"),
        # Clearly another provider's: the default, not a 404 on every request
        ("gemini", "qwen3:8b", "gemini-3.5-flash-lite"),
        ("gemini", "claude-haiku-5-5", "gemini-3.5-flash-lite"),
        ("anthropic", "qwen3:8b", "claude-haiku-5-5"),
        ("anthropic", "gemini-3.5-flash-lite", "claude-haiku-5-5"),
        ("ollama", "gemini-3.5-flash-lite", "qwen3:8b"),
        ("ollama", "claude-haiku-5-5", "qwen3:8b"),
    ],
)
def test_model_for(provider, model, used):
    assert model_for(provider, model) == used


def test_a_model_of_another_provider_is_replaced_with_a_warning(caplog):
    # Only LLM_PROVIDER changed: LLM_MODEL=qwen3:8b is still there from Ollama (found on 1 Dec)
    env = {"LLM_PROVIDER": "gemini", "GEMINI_API_KEY": "k", "LLM_MODEL": "qwen3:8b"}
    with caplog.at_level("WARNING"):
        assert provider_from_env(env).model == "gemini-3.5-flash-lite"
    assert "LLM_MODEL=qwen3:8b is not a gemini model: using gemini-3.5-flash-lite" in caplog.text
    caplog.clear()
    provider_from_env({"LLM_PROVIDER": "ollama", "LLM_MODEL": "qwen3:4b"})
    assert caplog.text == ""  # no warning for a model of the same provider


# ---------- query rewriting (task 3.6) ----------


def test_a_rewrite_with_a_placeholder_is_not_used():
    from common.llm.prompts import clean_rewrite

    assert clean_rewrite("Ayudas para el comedor escolar y libros de texto en [provincia]", "comedor y libros") is None
    assert clean_rewrite("Ayudas al alquiler en <ciudad>", "alquiler jóvenes") is None
    assert clean_rewrite("Becas para estudiantes de XXX", "becas") is None


def test_spain_is_not_added_unless_the_person_wrote_it():
    from common.llm.prompts import clean_rewrite

    assert clean_rewrite(
        "Ayudas para autónomos para crear su propio negocio en España", "quiero montar mi negocio"
    ) == ("Ayudas para autónomos para crear su propio negocio")
    assert (
        clean_rewrite("Ayudas agrícolas para agricultores, España", "soy agricultor")
        == "Ayudas agrícolas para agricultores"
    )
    # Written by the person: it stays
    assert (
        clean_rewrite("Becas de movilidad en España", "becas para estudiar en España") == "Becas de movilidad en España"
    )
    # Other places the person gave are kept
    assert clean_rewrite("Ayudas Erasmus para estudiantes de máster en Bilbao", "máster en Bilbao, Erasmus") == (
        "Ayudas Erasmus para estudiantes de máster en Bilbao"
    )


def test_the_rewrite_is_one_clean_line():
    from common.llm.prompts import clean_rewrite

    assert clean_rewrite("</think>\n\n«Ayudas al autoempleo»", "montar un negocio") == "Ayudas al autoempleo"
    assert clean_rewrite("Búsqueda reescrita: becas de música", "música") == "becas de música"
    assert clean_rewrite("", "becas") is None
    assert clean_rewrite("x" * 300, "becas") is None


def test_rewrite_query_asks_the_model_with_the_rewrite_prompt():
    from common.llm.prompts import REWRITE_SYSTEM

    seen = {}

    def handler(request):
        seen.update(body=json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": "Ayudas al autoempleo en España"}})

    provider = OllamaProvider("qwen3:8b", "http://ollama:11434", fake_http(handler))
    assert provider.rewrite_query("quiero montar mi negocio") == "Ayudas al autoempleo"
    assert seen["body"]["messages"][0]["content"] == REWRITE_SYSTEM
    assert seen["body"]["options"]["num_predict"] == 60


def test_a_timeout_gives_the_provider_a_short_http_client():
    quick = provider_from_env({"LLM_PROVIDER": "ollama"}, timeout=3)
    assert quick.http.timeout.read == 3 and quick.http.timeout.connect == 1
    assert provider_from_env({"LLM_PROVIDER": "ollama"}).http.timeout.read == 600  # summaries: unchanged


# --- A closing "La convocatoria no lo especifica." after cited fragments (demo rehearsal, 3 Dec) ---

CITED = "Pueden pedirla los padres o tutores [1]. Hay que presentar las facturas [2]."


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        (f"{CITED} {NOT_SPECIFIED}", CITED),  # the contradiction: cut
        (CITED + "\n\n" + NOT_SPECIFIED + "  ", CITED),
        (NOT_SPECIFIED, NOT_SPECIFIED),  # the whole answer: it stands
        (f"{NOT_SPECIFIED} [3] habla de otra cosa.", f"{NOT_SPECIFIED} [3] habla de otra cosa."),  # at the start
        (f"No hay datos sobre eso. {NOT_SPECIFIED}", f"No hay datos sobre eso. {NOT_SPECIFIED}"),  # no citation
        (f"{CITED} El plazo no lo especifica.", f"{CITED} El plazo no lo especifica."),  # other wording
        (CITED, CITED),
    ],
)
def test_drop_trailing_not_specified(answer, expected):
    assert drop_trailing_not_specified(answer) == expected


def stream_through(pieces):
    tail = TrailingNotSpecifiedFilter()
    out = [tail.feed(p) for p in pieces]
    return "".join(out), "".join(out) + tail.finish()


@pytest.mark.parametrize("size", [1, 2, 3, 7, 40, 1000])
def test_the_stream_filter_gives_the_same_text_as_the_whole_answer(size):
    for answer in (
        f"{CITED} {NOT_SPECIFIED}",
        NOT_SPECIFIED,
        f"{NOT_SPECIFIED} [3] dice algo.",
        CITED,
        f"{CITED} La convocatoria no lo especifica todo, pero sí [3].",
    ):
        pieces = [answer[i : i + size] for i in range(0, len(answer), size)]
        shown, final = stream_through(pieces)
        assert final.rstrip() == drop_trailing_not_specified(answer)
        assert len(shown) >= len(final.rstrip()) - len(NOT_SPECIFIED) - 1  # only the sentence is held back


def test_the_stream_filter_does_not_hold_back_ordinary_text():
    tail = TrailingNotSpecifiedFilter()
    assert tail.feed("Hay que presentar [1]") == "Hay que presentar [1]"
    assert tail.feed(". La ") == "."  # " La " could start the sentence
    assert tail.feed("cuantía es 2.000 € [2].") == " La cuantía es 2.000 € [2]."
    assert tail.finish() == ""
