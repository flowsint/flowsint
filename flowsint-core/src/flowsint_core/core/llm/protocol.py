from typing import AsyncIterator, List, Protocol

from .types import ChatMessage


class LLMProvider(Protocol):
    # Providers implement stream as an async generator (async def + yield), which
    # is a plain callable returning an AsyncIterator, not a coroutine.
    def stream(self, messages: List[ChatMessage]) -> AsyncIterator[str]: ...
    async def complete(self, messages: List[ChatMessage]) -> str: ...
