"""LLM adapter (PLAN.md, architecture rule 5): one interface, three providers.

    LLM_PROVIDER = ollama | gemini | anthropic   (empty or "none": no LLM, no summaries)
    LLM_MODEL    = the provider's model name     (empty: the default below; a name that is
                                                  clearly another provider's is ignored, with a warning)

- ollama: a local model (no API key, nothing leaves the machine). OLLAMA_URL says where Ollama
  runs: the `ollama` container (docker compose --profile ollama) or Ollama installed on the host
  (http://host.docker.internal:11434).
- gemini: Google's Gemini API, with GEMINI_API_KEY.
- anthropic: Claude, with ANTHROPIC_API_KEY.

Each provider only implements complete(system, user); summarize() and answer() are the same for
all of them. It lives in common/ because the ingestion worker writes the summaries (3.1) and
search-service will answer questions (3.5).
"""

from __future__ import annotations

import logging
import os
import time
from abc import ABC, abstractmethod
from collections.abc import Iterator
from dataclasses import dataclass

from common.llm.prompts import (
    ANSWER_SYSTEM,
    REWRITE_SYSTEM,
    SUMMARY_SYSTEM,
    GrantText,
    StreamCleaner,
    TrailingNotSpecifiedFilter,
    answer_user_message,
    clean_rewrite,
    clean_summary,
    drop_trailing_not_specified,
    rewrite_user_message,
    strip_reasoning,
    summary_user_message,
)

DEFAULT_MODELS = {
    # Qwen3 8B, Q4_K_M (5.2 GB): fits whole in an 8 GB GPU with an 8K context.
    "ollama": "qwen3:8b",
    # Current stable Flash-Lite (ai.google.dev, checked 22 Nov 2026): the cheapest Gemini.
    "gemini": "gemini-3.5-flash-lite",
    # Current Haiku: the cheapest Claude model.
    "anthropic": "claude-haiku-5-5",
}

# How each provider's model names start. Gemini and Claude only serve their own families; Ollama
# serves any open model, so for it only a Gemini or Claude name is clearly wrong.
OWN_PREFIXES = {"gemini": ("gemini-", "gemma-"), "anthropic": ("claude-",)}
API_ONLY_PREFIXES = ("gemini-", "claude-")

log = logging.getLogger(__name__)


def model_for(provider: str, model: str) -> str:
    """The model to use: LLM_MODEL, or the provider's default if it is empty or clearly belongs to
    another provider. Changing only LLM_PROVIDER (e.g. to gemini, with LLM_MODEL=qwen3:8b left from
    Ollama) then works instead of failing on every request with "model not found"."""
    model = model.strip()
    default = DEFAULT_MODELS[provider]
    if not model:
        return default
    name = model.lower().removeprefix("models/")
    own = OWN_PREFIXES.get(provider)
    foreign = not name.startswith(own) if own else name.startswith(API_ONLY_PREFIXES)
    if foreign:
        log.warning(
            "LLM_MODEL=%s is not a %s model: using %s, the default. Leave LLM_MODEL empty to use it.",
            model,
            provider,
            default,
        )
        return default
    return model


class LLMError(Exception):
    """The provider answered, but not with a usable result (bad request, refusal, bad format)."""


class LLMUnavailable(LLMError):
    """The provider cannot be reached (no server, network down, 5xx, rate limit). Retrying the
    next grant right away is pointless: the caller should stop and try again on the next run."""


class LLMConfigError(LLMError):
    """LLM_PROVIDER names an unknown provider, or its API key is missing."""


@dataclass(frozen=True)
class Completion:
    text: str
    input_tokens: int | None = None
    output_tokens: int | None = None
    seconds: float = 0.0


class LLMProvider(ABC):
    name: str

    def __init__(self, model: str) -> None:
        self.model = model

    @property
    def label(self) -> str:
        """Stored in grants.ai_summary_model, e.g. "ollama:qwen3:8b"."""
        return f"{self.name}:{self.model}"

    @abstractmethod
    def complete(self, system: str, user: str, max_tokens: int) -> Completion: ...

    def summarize(self, grant: GrantText) -> tuple[str, Completion]:
        """The five-bullet summary of a grant (raises MalformedSummary if the model ignores
        the format), and the completion, for timing and token counts."""
        started = time.monotonic()
        completion = self.complete(SUMMARY_SYSTEM, summary_user_message(grant), max_tokens=700)
        completion = Completion(
            completion.text, completion.input_tokens, completion.output_tokens, time.monotonic() - started
        )
        return clean_summary(completion.text), completion

    def warm_up(self) -> bool:
        """Prepare the model before the first request. Only a local model needs it (Ollama loads it
        into the GPU); the API providers have nothing to load, so it returns False."""
        return False

    def stream(self, system: str, user: str, max_tokens: int) -> Iterator[str]:
        """The answer in pieces as it is written. By default, all at once (Ollama overrides it)."""
        yield self.complete(system, user, max_tokens).text

    def answer(self, question: str, chunks: list[str], title: str | None = None) -> str:
        """Assistant (task 3.5): the answer to a question about a grant, from its fragments."""
        text = self.complete(ANSWER_SYSTEM, answer_user_message(question, chunks, title), max_tokens=600).text
        return drop_trailing_not_specified(strip_reasoning(text).strip())

    def stream_answer(self, question: str, chunks: list[str], title: str | None = None) -> Iterator[str]:
        """The same answer, in pieces, without any reasoning the model may write first, nor a
        closing "La convocatoria no lo especifica." after cited fragments (as answer())."""
        cleaner = StreamCleaner()
        tail = TrailingNotSpecifiedFilter()
        for piece in self.stream(ANSWER_SYSTEM, answer_user_message(question, chunks, title), max_tokens=600):
            if text := tail.feed(cleaner.feed(piece)):
                yield text
        if text := tail.feed(cleaner.finish()):
            yield text
        if rest := tail.finish().rstrip():
            yield rest

    def rewrite_query(self, query: str) -> str | None:
        """Search (task 3.6): the query in the words of an official call, or None if the answer
        cannot be used. Raises LLMError like complete(); the caller falls back to the query."""
        text = self.complete(REWRITE_SYSTEM, rewrite_user_message(query), max_tokens=60).text
        return clean_rewrite(text, query)


def provider_from_env(env: dict[str, str] | None = None, timeout: float | None = None) -> LLMProvider | None:
    """The provider chosen in the environment, or None when LLM_PROVIDER is empty or "none".
    With `timeout` (seconds), every request gives up after that long and is not retried: for calls
    that someone is waiting for, such as rewriting a search (task 3.6)."""
    env = os.environ if env is None else env
    name = env.get("LLM_PROVIDER", "").strip().lower()
    if name in ("", "none"):
        return None
    if name not in DEFAULT_MODELS:
        raise LLMConfigError(f"Unknown LLM_PROVIDER {name!r} (use ollama, gemini, anthropic or none)")
    model = model_for(name, env.get("LLM_MODEL", ""))

    if name == "ollama":
        from common.llm.ollama import DEFAULT_KEEP_ALIVE, OllamaProvider

        return OllamaProvider(
            model,
            env.get("OLLAMA_URL", "").strip() or "http://ollama:11434",
            http=_http(timeout),
            keep_alive=env.get("OLLAMA_KEEP_ALIVE", "").strip() or DEFAULT_KEEP_ALIVE,
        )
    if name == "gemini":
        from common.llm.gemini import GeminiProvider

        key = env.get("GEMINI_API_KEY", "").strip()
        if not key:
            raise LLMConfigError("LLM_PROVIDER=gemini needs GEMINI_API_KEY")
        return GeminiProvider(model, key, http=_http(timeout))

    from common.llm.anthropic import AnthropicProvider

    key = env.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise LLMConfigError("LLM_PROVIDER=anthropic needs ANTHROPIC_API_KEY")
    if timeout is None:
        return AnthropicProvider(model, key)
    import anthropic

    return AnthropicProvider(model, key, client=anthropic.Anthropic(api_key=key, timeout=timeout, max_retries=0))


def _http(timeout: float | None):
    """An HTTP client with a short timeout, or None for the provider's own default."""
    if timeout is None:
        return None
    import httpx

    return httpx.Client(timeout=httpx.Timeout(timeout, connect=min(1.0, timeout)))
