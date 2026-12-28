"""Tests for the LiteLLM provider and its wiring."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import litellm
import pytest

from flowsint_core.core.llm import ChatMessage, MessageRole, create_llm_provider
from flowsint_core.core.llm.providers.litellm import LiteLLMProvider
from flowsint_core.core.services.key_service import keyService

MESSAGES = [
    ChatMessage(role=MessageRole.SYSTEM, content="You analyze OSINT graphs."),
    ChatMessage(role=MessageRole.USER, content="Summarize the domain example.com."),
]


@pytest.fixture
def acompletion(monkeypatch):
    calls = []

    async def fake_acompletion(**kwargs):
        calls.append(kwargs)
        if kwargs.get("stream"):

            async def chunks():
                for text in ["exam", None, "ple.com"]:
                    yield SimpleNamespace(
                        choices=[SimpleNamespace(delta=SimpleNamespace(content=text))]
                    )
                yield SimpleNamespace(choices=[])  # usage-only chunk

            return chunks()
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content="A domain."))]
        )

    monkeypatch.setattr(litellm, "acompletion", fake_acompletion)
    return calls


@pytest.mark.asyncio
async def test_complete_sends_messages_and_drops_unsupported_params(acompletion):
    provider = LiteLLMProvider(model="anthropic/claude-haiku-4-5")

    assert await provider.complete(MESSAGES) == "A domain."

    call = acompletion[0]
    assert call["model"] == "anthropic/claude-haiku-4-5"
    assert call["messages"] == [
        {"role": "system", "content": "You analyze OSINT graphs."},
        {"role": "user", "content": "Summarize the domain example.com."},
    ]
    assert call["drop_params"] is True
    # No key or base: LiteLLM uses the upstream's own env vars
    assert "api_key" not in call and "api_base" not in call


@pytest.mark.asyncio
async def test_stream_yields_text_deltas(acompletion):
    provider = LiteLLMProvider(
        api_key="sk-proxy", model="gpt-4.1-mini", api_base="http://localhost:4000"
    )

    chunks = [c async for c in provider.stream(MESSAGES)]

    assert chunks == ["exam", "ple.com"]
    call = acompletion[0]
    assert call["stream"] is True
    assert call["api_key"] == "sk-proxy"
    assert call["api_base"] == "http://localhost:4000"


@pytest.mark.asyncio
async def test_missing_model_is_reported(acompletion):
    with pytest.raises(ValueError, match="LLM_MODEL is required"):
        await LiteLLMProvider().complete(MESSAGES)
    assert acompletion == []


def test_factory_builds_litellm_without_an_api_key(monkeypatch):
    monkeypatch.delenv("LITELLM_API_KEY", raising=False)
    monkeypatch.setenv("LLM_MODEL", "bedrock/anthropic.claude-sonnet")
    monkeypatch.setenv("LITELLM_API_BASE", "")

    provider = create_llm_provider(provider="litellm", api_key=None)

    assert isinstance(provider, LiteLLMProvider)
    assert provider._model == "bedrock/anthropic.claude-sonnet"
    assert provider._api_key is None and provider._api_base is None


def test_factory_reads_proxy_settings_from_env(monkeypatch):
    monkeypatch.setenv("LITELLM_API_KEY", "sk-env")
    monkeypatch.setenv("LITELLM_API_BASE", "http://litellm:4000")

    provider = create_llm_provider(provider="litellm", model="gpt-4.1-mini")

    assert provider._api_key == "sk-env"
    assert provider._api_base == "http://litellm:4000"
    # Proxy model names are routed through the proxy, not by their vendor prefix
    assert provider._model == "litellm_proxy/gpt-4.1-mini"


def test_factory_still_requires_keys_for_other_providers(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(ValueError, match="OPENAI_API_KEY"):
        create_llm_provider(provider="openai", api_key=None)


@pytest.mark.parametrize(
    ("provider", "llm_model", "expected_names", "expected"),
    [
        ("mistral", None, ["MISTRAL_API_KEY"], False),
        ("openai", None, ["OPENAI_API_KEY"], True),
        ("litellm", None, ["LITELLM_API_KEY"], True),
        ("litellm", "anthropic/claude-haiku-4-5", None, True),
    ],
)
def test_chat_key_exist_follows_llm_provider(
    monkeypatch, provider, llm_model, expected_names, expected
):
    monkeypatch.setenv("LLM_PROVIDER", provider)
    if llm_model:
        monkeypatch.setenv("LLM_MODEL", llm_model)
    else:
        monkeypatch.delenv("LLM_MODEL", raising=False)
    repo = MagicMock()
    repo.chat_key_exist.return_value = expected
    service = keyService.__new__(keyService)
    service._key_repo = repo

    assert service.chat_key_exist("user-id") is expected
    if expected_names is None:
        # A configured LiteLLM model can run on server-side credentials
        repo.chat_key_exist.assert_not_called()
    else:
        repo.chat_key_exist.assert_called_once_with("user-id", expected_names)
