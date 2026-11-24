"""Local model through Ollama's REST API (POST /api/chat, docs.ollama.com/api/chat)."""

from __future__ import annotations

import json
from collections.abc import Iterator

import httpx

from common.llm.provider import Completion, LLMError, LLMProvider, LLMUnavailable

# How long Ollama keeps the model in the GPU after the last request (OLLAMA_KEEP_ALIVE). Ollama's
# own default is 5 minutes; 1 hour covers a demo or a review session without a ~10 s reload.
DEFAULT_KEEP_ALIVE = "1h"

# 8K tokens: the prompt (instructions + up to 16,000 characters of text) and the answer fit,
# and the model plus its context cache stay inside an 8 GB GPU (Ollama defaults to 4K there).
NUM_CTX = 8192


class OllamaProvider(LLMProvider):
    name = "ollama"

    def __init__(
        self, model: str, url: str, http: httpx.Client | None = None, keep_alive: str = DEFAULT_KEEP_ALIVE
    ) -> None:
        super().__init__(model)
        self.url = url.rstrip("/")
        # A duration ("1h", "30m"), "-1" (never unload) or "0" (unload right after each answer).
        self.keep_alive = int(keep_alive) if keep_alive.lstrip("-").isdigit() else keep_alive
        # The first call loads the model into the GPU (~10 s); a long text on a CPU can take minutes.
        self.http = http or httpx.Client(timeout=httpx.Timeout(600.0, connect=10.0))

    def _body(self, system: str, user: str, max_tokens: int, stream: bool) -> dict:
        if self.model.startswith(("qwen3", "hf.co/Qwen/Qwen3")):
            # Qwen3's own switch to answer without reasoning. Needed with the GGUF from Hugging
            # Face: its template ignores "think": false, and the model then writes its reasoning
            # (in English, without <think> tags) into the answer: ~650 tokens instead of ~30.
            # A stray "</think>" may still start the answer; clean_summary removes it.
            user = f"{user}\n\n/no_think"
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "stream": stream,
            # Qwen3 "thinks" before answering by default: slower, and not needed to summarise.
            "think": False,
            "options": {"num_ctx": NUM_CTX, "num_predict": max_tokens, "temperature": 0.2},
            "keep_alive": self.keep_alive,  # keep the model loaded between grants and questions
        }
        return body

    def _check(self, res: httpx.Response) -> None:
        if res.status_code == 404:
            raise LLMUnavailable(f"Ollama has no model {self.model!r}: run `ollama pull {self.model}`")
        if res.status_code >= 500:
            raise LLMUnavailable(f"Ollama error {res.status_code}")
        if res.status_code != 200:
            raise LLMError(f"Ollama error {res.status_code}")

    def stream(self, system: str, user: str, max_tokens: int) -> Iterator[str]:
        """Ollama sends one JSON object per line while it writes ("stream": true)."""
        body = self._body(system, user, max_tokens, stream=True)
        try:
            with self.http.stream("POST", f"{self.url}/api/chat", json=body) as res:
                if res.status_code != 200:
                    res.read()
                    self._check(res)
                for line in res.iter_lines():
                    if not line.strip():
                        continue
                    data = json.loads(line)
                    if data.get("error"):
                        raise LLMError(f"Ollama error: {data['error']}")
                    if piece := data.get("message", {}).get("content"):
                        yield piece
                    if data.get("done"):
                        return
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Ollama not reachable at {self.url}: {exc}") from exc

    def warm_up(self) -> bool:
        """Load the model into the GPU and run one tiny answer now, so the first real question
        does not wait for them. Measured on the RTX 4060: loading alone left the first question
        at ~20 s (the first inference is slow too); with this, it starts like any other.

        It uses the assistant's system prompt (Ollama then reuses it from its prompt cache) and
        the same num_ctx as every request: with another context size Ollama loads the model again."""
        from common.llm.prompts import ANSWER_SYSTEM

        self.complete(ANSWER_SYSTEM, "Hola", max_tokens=1)
        return True

    def complete(self, system: str, user: str, max_tokens: int) -> Completion:
        body = self._body(system, user, max_tokens, stream=False)
        try:
            res = self.http.post(f"{self.url}/api/chat", json=body)
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Ollama not reachable at {self.url}: {exc}") from exc
        if res.status_code == 404:
            raise LLMUnavailable(f"Ollama has no model {self.model!r}: run `ollama pull {self.model}`")
        if res.status_code >= 500:
            raise LLMUnavailable(f"Ollama error {res.status_code}: {res.text[:200]}")
        if res.status_code != 200:
            raise LLMError(f"Ollama error {res.status_code}: {res.text[:200]}")
        data = res.json()
        return Completion(
            text=data["message"]["content"],
            input_tokens=data.get("prompt_eval_count"),
            output_tokens=data.get("eval_count"),
        )
