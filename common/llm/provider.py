"""LLM adapter (PLAN.md, architecture rule 5): one interface, three providers.

    LLM_PROVIDER = ollama | gemini | anthropic   (empty or "none": no LLM, no summaries)
    LLM_MODEL    = the provider's model name     (empty: the default below)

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

import os
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass

from common.llm.prompts import (
    ANSWER_SYSTEM,
    SUMMARY_SYSTEM,
    GrantText,
    answer_user_message,
    clean_summary,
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

    def answer(self, question: str, chunks: list[str]) -> str:
        return self.complete(ANSWER_SYSTEM, answer_user_message(question, chunks), max_tokens=1200).text.strip()


def provider_from_env(env: dict[str, str] | None = None) -> LLMProvider | None:
    """The provider chosen in the environment, or None when LLM_PROVIDER is empty or "none"."""
    env = os.environ if env is None else env
    name = env.get("LLM_PROVIDER", "").strip().lower()
    if name in ("", "none"):
        return None
    if name not in DEFAULT_MODELS:
        raise LLMConfigError(f"Unknown LLM_PROVIDER {name!r} (use ollama, gemini, anthropic or none)")
    model = env.get("LLM_MODEL", "").strip() or DEFAULT_MODELS[name]

    if name == "ollama":
        from common.llm.ollama import OllamaProvider

        return OllamaProvider(model, env.get("OLLAMA_URL", "").strip() or "http://ollama:11434")
    if name == "gemini":
        from common.llm.gemini import GeminiProvider

        key = env.get("GEMINI_API_KEY", "").strip()
        if not key:
            raise LLMConfigError("LLM_PROVIDER=gemini needs GEMINI_API_KEY")
        return GeminiProvider(model, key)

    from common.llm.anthropic import AnthropicProvider

    key = env.get("ANTHROPIC_API_KEY", "").strip()
    if not key:
        raise LLMConfigError("LLM_PROVIDER=anthropic needs ANTHROPIC_API_KEY")
    return AnthropicProvider(model, key)
