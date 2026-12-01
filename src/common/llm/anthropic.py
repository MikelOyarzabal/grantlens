"""Claude through the official Anthropic Python SDK (Messages API)."""

from __future__ import annotations

from common.llm.provider import Completion, LLMError, LLMProvider, LLMUnavailable


class AnthropicProvider(LLMProvider):
    name = "anthropic"

    def __init__(self, model: str, api_key: str, client=None) -> None:
        super().__init__(model)
        import anthropic  # only needed with LLM_PROVIDER=anthropic

        self._anthropic = anthropic
        self.client = client or anthropic.Anthropic(api_key=api_key, timeout=120.0)

    def complete(self, system: str, user: str, max_tokens: int) -> Completion:
        anthropic = self._anthropic
        try:
            response = self.client.messages.create(
                model=self.model,
                # Haiku thinks before answering (adaptive thinking); low effort is enough to
                # summarise, and the margin keeps the thinking from cutting the answer short.
                max_tokens=max_tokens + 4000,
                output_config={"effort": "low"},
                system=system,
                messages=[{"role": "user", "content": user}],
            )
        except (anthropic.RateLimitError, anthropic.InternalServerError, anthropic.APIConnectionError) as exc:
            raise LLMUnavailable(f"Anthropic API unavailable: {exc}") from exc
        except anthropic.APIStatusError as exc:
            if exc.status_code >= 500:
                raise LLMUnavailable(f"Anthropic API error {exc.status_code}: {exc.message}") from exc
            raise LLMError(f"Anthropic API error {exc.status_code}: {exc.message}") from exc

        if response.stop_reason == "refusal":
            raise LLMError(f"Claude declined: {response.stop_details}")
        text = "".join(block.text for block in response.content if block.type == "text")
        return Completion(
            text=text, input_tokens=response.usage.input_tokens, output_tokens=response.usage.output_tokens
        )
