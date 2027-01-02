import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from flowsint_core.core.graph.serializer import GraphSerializer
from flowsint_enrichers import ENRICHER_REGISTRY
from flowsint_enrichers.ip import to_tor as tor
from flowsint_types.ip import Ip

FULL = "192.0.2.1\n2001:db8::1\n"
EXIT = "192.0.2.2\n2001:db8::1\n"


@pytest.fixture
def enricher():
    return ENRICHER_REGISTRY.get_enricher(
        "ip_to_tor", "s", "t", graph_service=MagicMock()
    )


@pytest.fixture
def cache(monkeypatch):
    values, locks = {}, {}

    async def put(key, value, *, ex, nx=False):
        assert ex == (3600 if nx else 86400)
        if nx and key in values:
            return False
        values[key] = value
        return True

    redis = MagicMock()
    redis.__aenter__.return_value = redis
    redis.get = AsyncMock(side_effect=values.get)
    redis.set = AsyncMock(side_effect=put)
    redis.lock.side_effect = lambda key, **kwargs: locks.setdefault(key, asyncio.Lock())
    monkeypatch.setattr(tor.Redis, "from_url", lambda *a, **kw: redis)
    return values


@pytest.fixture
def fetch(monkeypatch):
    monkeypatch.setattr(tor, "MIN_ADDRESSES", 2)

    async def reply(url):
        await asyncio.sleep(0)  # Let concurrent tasks contend for the refresh lock.
        data = {tor.SOURCE + "?full": FULL, tor.SOURCE + "?exit": EXIT}
        return httpx.Response(200, text=data[url], request=httpx.Request("GET", url))

    get = AsyncMock(side_effect=reply)
    client = MagicMock()
    client.return_value.__aenter__.return_value.get = get
    monkeypatch.setattr(httpx, "AsyncClient", client)
    return get


@pytest.mark.asyncio
async def test_batch_and_graph(enricher, cache, fetch):
    assert enricher.input_schema()["type"] == enricher.output_schema()["type"] == "Ip"
    ips = enricher.preprocess(["192.0.2.1", "192.0.2.2", "2001:0db8:0::1", "192.0.2.3"])
    ips[0].isp = "Example"
    results = await enricher.scan(ips)
    assert [(ip.is_tor, ip.is_tor_exit) for ip in results] == [
        (True, False),
        (True, True),
        (True, True),
        (False, False),
    ]
    assert results[2].address == "2001:0db8:0::1"
    assert all(ip.tor_source == tor.SOURCE and not ip.tor_stale for ip in results)
    assert results[0].tor_checked_at >= results[0].tor_full_fetched_at
    assert results[0].tor_checked_at >= results[0].tor_exit_fetched_at
    enricher.postprocess(results, ips)
    assert enricher.graph_service.create_node_from_flowsint_type.call_count == 4
    props = GraphSerializer.flowsint_type_to_neo4j_dict(results[0])
    assert props["nodeProperties.is_tor_exit"] is False
    assert props["nodeProperties.isp"] == "Example"
    await enricher.scan(ips)
    assert fetch.await_count == 2


@pytest.mark.asyncio
async def test_simultaneous_scans(enricher, cache, fetch):
    batches = await asyncio.gather(
        *(enricher.scan([Ip(address="192.0.2.2")]) for _ in range(5))
    )
    assert all(batch[0].is_tor_exit for batch in batches)
    assert fetch.await_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "body", ["", "192.0.2.1", FULL + "invalid", "<html>blocked</html>"]
)
async def test_bad_refresh_preserves_stale_snapshot(enricher, cache, fetch, body):
    old = datetime.now(UTC) - timedelta(hours=2)
    key = "flowsint:tor:v1:full"
    saved = cache[key] = tor.Feed(
        addresses={"192.0.2.1"}, fetched=old
    ).model_dump_json()
    fetch.side_effect = lambda url: httpx.Response(
        200, text=body, request=httpx.Request("GET", url)
    )
    ip, other = await enricher.scan([Ip(address="192.0.2.1"), Ip(address="192.0.2.2")])
    assert ip.is_tor and ip.tor_stale and ip.is_tor_exit is None
    assert ip.tor_full_fetched_at == old and cache[key] == saved
    assert other.is_tor is None
    enricher.graph_service.log_graph_message.assert_called()
    await enricher.scan([ip])
    assert fetch.await_count == 2


@pytest.mark.asyncio
async def test_exit_only_and_total_failure(enricher, cache, fetch):
    def exit_only(url):
        if url.endswith("?full"):
            raise httpx.ReadTimeout("timeout")
        return httpx.Response(200, text=EXIT, request=httpx.Request("GET", url))

    fetch.side_effect = exit_only
    a, b = await enricher.scan([Ip(address="192.0.2.2"), Ip(address="192.0.2.3")])
    assert a.is_tor and a.is_tor_exit
    assert b.is_tor is None and b.is_tor_exit is False
    cache.clear()
    fetch.side_effect = httpx.ConnectError("offline")
    (result,) = await enricher.scan([a])
    assert result.is_tor is result.is_tor_exit is None
    assert result.tor_exit_fetched_at is None


@pytest.mark.asyncio
async def test_cache_outage_does_not_bypass_rate_limit(
    enricher, cache, fetch, monkeypatch
):
    assert await enricher.scan([]) == []
    monkeypatch.setattr(
        tor.Redis.from_url().get, "side_effect", tor.RedisError("offline")
    )
    (ip,) = await enricher.scan([Ip(address="192.0.2.1")])
    assert ip.is_tor is ip.is_tor_exit is None
    fetch.assert_not_awaited()


@pytest.mark.asyncio
async def test_expired_snapshot_and_rate_limit(enricher, cache, fetch):
    cache["flowsint:tor:v1:full"] = tor.Feed(
        addresses={"192.0.2.1"}, fetched=datetime.now(UTC) - timedelta(days=1)
    ).model_dump_json()
    fetch.side_effect = lambda url: httpx.Response(
        429, request=httpx.Request("GET", url)
    )
    for _ in range(2):
        (ip,) = await enricher.scan([Ip(address="192.0.2.1")])
        assert ip.is_tor is None and ip.tor_full_fetched_at is None
    assert fetch.await_count == 2
