"""Google Gemini through its REST API (generateContent, aistudio.google.com/api-reference)."""

from __future__ import annotations

import httpx

from common.llm.provider import Completion, LLMError, LLMProvider, LLMUnavailable

API_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"


class GeminiProvider(LLMProvider):
    name = "gemini"

    def __init__(self, model: str, api_key: str, http: httpx.Client | None = None) -> None:
        super().__init__(model)
        self.api_key = api_key
        self.http = http or httpx.Client(timeout=httpx.Timeout(120.0, connect=10.0))

    def complete(self, system: str, user: str, max_tokens: int) -> Completion:
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                # Gemini 3 models think before answering; a low level is enough to summarise.
                # The thinking tokens count against maxOutputTokens, hence the margin.
                "thinkingConfig": {"thinkingLevel": "LOW"},
                "maxOutputTokens": max_tokens + 2000,
            },
        }
        try:
            res = self.http.post(
                API_URL.format(model=self.model), json=body, headers={"x-goog-api-key": self.api_key}
            )
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Gemini API not reachable: {exc}") from exc
        if res.status_code == 429 or res.status_code >= 500:
            raise LLMUnavailable(f"Gemini API error {res.status_code}: {res.text[:200]}")
        if res.status_code != 200:
            raise LLMError(f"Gemini API error {res.status_code}: {res.text[:200]}")
        data = res.json()
        candidates = data.get("candidates") or []
        if not candidates or candidates[0].get("finishReason") not in ("STOP", "MAX_TOKENS"):
            reason = candidates[0].get("finishReason") if candidates else data.get("promptFeedback")
            raise LLMError(f"Gemini gave no answer: {reason}")
        parts = candidates[0].get("content", {}).get("parts", [])
        usage = data.get("usageMetadata", {})
        return Completion(
            # Thought summaries, if any, come as parts with "thought": true.
            text="".join(p.get("text", "") for p in parts if not p.get("thought")),
            input_tokens=usage.get("promptTokenCount"),
            output_tokens=usage.get("candidatesTokenCount"),
        )
