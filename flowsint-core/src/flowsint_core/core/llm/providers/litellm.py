from typing import AsyncIterator, List, Optional

from ..types import ChatMessage

_PROXY_PREFIX = "litellm_proxy/"


class LiteLLMProvider:
    """Any model LiteLLM can reach: OpenAI, Anthropic, Gemini, Bedrock, Azure,
    Ollama, ... The model string picks the upstream (e.g. ``anthropic/...``,
    ``bedrock/...``, ``ollama/...``). With ``api_base`` set to a LiteLLM proxy,
    requests go through it and ``model`` is the proxy's model name.

    Without an API key LiteLLM uses the upstream's own environment variables
    (``ANTHROPIC_API_KEY``, ``AWS_*``, ...).
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        api_base: Optional[str] = None,
    ):
        self._api_key = api_key
        # Behind a proxy the model is the proxy's model name; an unprefixed name
        # like "gemini-2.5-flash" would otherwise be sent in that vendor's own
        # format instead of the proxy's OpenAI-compatible one.
        if api_base and model and not model.startswith(_PROXY_PREFIX):
            model = _PROXY_PREFIX + model
        self._model = model
        self._api_base = api_base

    def _params(self, messages: List[ChatMessage]) -> dict:
        if not self._model:
            raise ValueError(
                "LLM_MODEL is required with LLM_PROVIDER=litellm, e.g. "
                "'anthropic/claude-sonnet-4-5', 'bedrock/<model id>' or a LiteLLM proxy model name."
            )
        params: dict = {
            "model": self._model,
            "messages": [
                {"role": m.role.value, "content": m.content} for m in messages
            ],
            # Upstreams reject OpenAI params they don't support; drop them instead
            # of failing the request.
            "drop_params": True,
        }
        if self._api_key:
            params["api_key"] = self._api_key
        if self._api_base:
            params["api_base"] = self._api_base
        return params

    async def stream(self, messages: List[ChatMessage]) -> AsyncIterator[str]:
        import litellm

        response = await litellm.acompletion(**self._params(messages), stream=True)

        async for chunk in response:
            if chunk.choices and chunk.choices[0].delta.content is not None:
                yield chunk.choices[0].delta.content

    async def complete(self, messages: List[ChatMessage]) -> str:
        import litellm

        response = await litellm.acompletion(**self._params(messages))

        content = response.choices[0].message.content
        return content if isinstance(content, str) else ""
