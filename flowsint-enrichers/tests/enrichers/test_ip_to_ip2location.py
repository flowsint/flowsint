from unittest.mock import MagicMock, patch

import pytest
import requests

from flowsint_enrichers.ip.to_ip2location import (
    IP2LOCATION_API_URL,
    IpToIp2LocationEnricher,
)
from flowsint_types.ip import Ip


def _mock_response(payload, status_code=200):
    resp = MagicMock()
    resp.status_code = status_code
    resp.json.return_value = payload
    resp.raise_for_status.return_value = None
    return resp


@pytest.mark.asyncio
async def test_ip_to_ip2location_keyless_enrichment(monkeypatch):
    monkeypatch.delenv("IP2LOCATION_API_KEY", raising=False)
    payload = {
        "ip": "8.8.8.8",
        "country_code": "US",
        "country_name": "United States of America",
        "region_name": "California",
        "city_name": "Mountain View",
        "latitude": 37.38605,
        "longitude": -122.08385,
        "zip_code": "94043",
        "time_zone": "-08:00",
        "asn": "15169",
        "as": "Google LLC",
        "is_proxy": False,
    }
    enricher = IpToIp2LocationEnricher()
    with patch("flowsint_enrichers.ip.to_ip2location.requests.get") as mock_get:
        mock_get.return_value = _mock_response(payload)
        results = await enricher.scan([Ip(address="8.8.8.8")])

    assert len(results) == 1
    ip = results[0]
    assert ip.country == "United States of America"
    assert ip.city == "Mountain View"
    assert ip.latitude == 37.38605
    assert ip.longitude == -122.08385
    assert ip.isp == "Google LLC"
    mock_get.assert_called_once_with(
        IP2LOCATION_API_URL, params={"ip": "8.8.8.8"}, timeout=10
    )


@pytest.mark.asyncio
async def test_ip_to_ip2location_with_api_key_prefers_isp(monkeypatch):
    monkeypatch.setenv("IP2LOCATION_API_KEY", "test-api-key")
    payload = {
        "ip": "1.1.1.1",
        "country_code": "US",
        "country_name": "United States of America",
        "city_name": "Los Angeles",
        "latitude": 34.05223,
        "longitude": -118.24368,
        "as": "Cloudflare Inc.",
        "isp": "Cloudflare, Inc.",
    }
    enricher = IpToIp2LocationEnricher()
    with patch("flowsint_enrichers.ip.to_ip2location.requests.get") as mock_get:
        mock_get.return_value = _mock_response(payload)
        results = await enricher.scan([Ip(address="1.1.1.1")])

    assert len(results) == 1
    assert results[0].isp == "Cloudflare, Inc."
    mock_get.assert_called_once_with(
        IP2LOCATION_API_URL,
        params={"ip": "1.1.1.1", "key": "test-api-key"},
        timeout=10,
    )


@pytest.mark.asyncio
async def test_ip_to_ip2location_handles_error_payload_and_network_failure(monkeypatch):
    monkeypatch.delenv("IP2LOCATION_API_KEY", raising=False)
    enricher = IpToIp2LocationEnricher()

    with patch("flowsint_enrichers.ip.to_ip2location.requests.get") as mock_get:
        mock_get.return_value = _mock_response(
            {"error": {"error_code": 10001, "error_message": "Invalid API key."}}
        )
        assert await enricher.scan([Ip(address="8.8.8.8")]) == []

    with patch(
        "flowsint_enrichers.ip.to_ip2location.requests.get",
        side_effect=requests.RequestException("timeout"),
    ):
        assert await enricher.scan([Ip(address="8.8.8.8")]) == []
