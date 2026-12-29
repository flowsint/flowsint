import asyncio
import os
from datetime import UTC, datetime, timedelta
from ipaddress import ip_address

import httpx
from pydantic import AwareDatetime, BaseModel, Field
from redis.asyncio import Redis
from redis.exceptions import RedisError

from flowsint_core.core.enricher_base import Enricher
from flowsint_enrichers.registry import flowsint_enricher
from flowsint_types.ip import Ip

SOURCE = "https://www.dan.me.uk/torlist/"
HOUR = 3600
MIN_ADDRESSES = 100  # Reject implausibly short snapshots, even on HTTP 200.


class Feed(BaseModel):
    addresses: set[str] = Field(default_factory=set)
    fetched: AwareDatetime | None = None

    @property
    def fresh(self) -> bool:
        cutoff = datetime.now(UTC) - timedelta(seconds=HOUR)
        return self.fetched is not None and self.fetched > cutoff


async def _download(name: str) -> Feed:
    async with asyncio.timeout(10), httpx.AsyncClient() as client:
        response = await client.get(f"{SOURCE}?{name}")
        response.raise_for_status()
        addresses = {
            str(ip_address(line.strip()))
            for line in response.text.splitlines()
            if line.strip()
        }
        if response.status_code != 200 or len(addresses) < MIN_ADDRESSES:
            raise ValueError("Incomplete Tor list")
        return Feed(addresses=addresses, fetched=datetime.now(UTC))


async def _feed(cache: Redis, name: str) -> Feed:
    key = f"flowsint:tor:v1:{name}"
    feed = Feed()
    try:
        raw = await cache.get(key)
        if raw:
            feed = Feed.model_validate_json(raw)
        if feed.fresh:
            return feed

        async with cache.lock(f"{key}:lock", timeout=25, blocking_timeout=13):
            # Limit failed attempts too. A concurrent worker may have just refreshed.
            if await cache.set(f"{key}:attempt", "1", nx=True, ex=HOUR):
                feed = await _download(name)
                await cache.set(key, feed.model_dump_json(), ex=24 * HOUR)
            else:
                raw = await cache.get(key)
                feed = Feed.model_validate_json(raw) if raw else Feed()
    except (RedisError, httpx.HTTPError, TimeoutError, ValueError):
        pass  # Only the last valid snapshot may be used. Never renew its TTL.
    if feed.fetched and feed.fetched > datetime.now(UTC) - timedelta(hours=24):
        return feed
    return Feed()


@flowsint_enricher
class IpToTorEnricher(Enricher):
    """[Dan.me.uk] Check public Tor relay and exit lists locally for IPv4 and IPv6 addresses."""

    InputType = Ip
    OutputType = Ip

    @classmethod
    def name(cls) -> str:
        return "ip_to_tor"

    @classmethod
    def category(cls) -> str:
        return "Ip"

    @classmethod
    def key(cls) -> str:
        return "address"

    async def scan(self, data: list[Ip]) -> list[Ip]:
        ips = [ip for ip in data if isinstance(ip, Ip)]
        if not ips:
            return []
        async with Redis.from_url(
            os.environ["REDIS_URL"], socket_connect_timeout=2, socket_timeout=2
        ) as cache:
            full, exits = await asyncio.gather(
                _feed(cache, "full"), _feed(cache, "exit")
            )

        checked = datetime.now(UTC)
        stale = False
        for name, feed in (("full", full), ("exit", exits)):
            if not feed.fresh:
                stale |= feed.fetched is not None
                status = "using stale data" if feed.fetched else "unavailable"
                self.log_graph_message(f"Tor {name} list: {status}")

        for ip in ips:
            address = str(ip_address(ip.address))
            ip.is_tor_exit = address in exits.addresses if exits.fetched else None
            # An exit address may differ from the advertised relay address.
            if ip.is_tor_exit or address in full.addresses:
                ip.is_tor = True
            else:
                ip.is_tor = False if full.fetched and exits.fetched else None
            ip.tor_checked_at = checked
            ip.tor_source = SOURCE
            ip.tor_full_fetched_at = full.fetched
            ip.tor_exit_fetched_at = exits.fetched
            ip.tor_stale = stale
        return ips

    def postprocess(
        self, results: list[Ip], input_data: list[Ip] | None = None
    ) -> list[Ip]:
        for ip in results:
            self.create_node(ip)
        return results
