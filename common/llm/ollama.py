"""Local model through Ollama's REST API (POST /api/chat, docs.ollama.com/api/chat)."""

from __future__ import annotations

import httpx

from common.llm.provider import Completion, LLMError, LLMProvider, LLMUnavailable

# 8K tokens: the prompt (instructions + up to 16,000 characters of text) and the answer fit,
# and the model plus its context cache stay inside an 8 GB GPU (Ollama defaults to 4K there).
NUM_CTX = 8192


class OllamaProvider(LLMProvider):
    name = "ollama"

    def __init__(self, model: str, url: str, http: httpx.Client | None = None) -> None:
        super().__init__(model)
        self.url = url.rstrip("/")
        # The first call loads the model into the GPU (~10 s); a long text on a CPU can take minutes.
        self.http = http or httpx.Client(timeout=httpx.Timeout(600.0, connect=10.0))

    def complete(self, system: str, user: str, max_tokens: int) -> Completion:
        if self.model.startswith(("qwen3", "hf.co/Qwen/Qwen3")):
            # Qwen3's own switch to answer without reasoning. Needed with the GGUF from Hugging
            # Face: its template ignores "think": false, and the model then writes its reasoning
            # (in English, without <think> tags) into the answer: ~650 tokens instead of ~30.
            # A stray "</think>" may still start the answer; clean_summary removes it.
            user = f"{user}\n\n/no_think"
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "stream": False,
            # Qwen3 "thinks" before answering by default: slower, and not needed to summarise.
            "think": False,
            "options": {"num_ctx": NUM_CTX, "num_predict": max_tokens, "temperature": 0.2},
            "keep_alive": "10m",  # keep the model loaded between grants
        }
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
