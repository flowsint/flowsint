import os
from typing import Any, Dict, List, Optional

import requests

from flowsint_core.core.enricher_base import Enricher
from flowsint_enrichers.registry import flowsint_enricher
from flowsint_types.ip import Ip

IP2LOCATION_API_URL = "https://api.ip2location.io/"


@flowsint_enricher
class IpToIp2LocationEnricher(Enricher):
    """[IP2Location.io] Get geolocation and network data for IP addresses."""

    InputType = Ip
    OutputType = Ip

    def __init__(
        self,
        sketch_id: Optional[str] = None,
        scan_id: Optional[str] = None,
        vault: Any = None,
        params: Optional[Dict[str, Any]] = None,
    ) -> None:
        super().__init__(
            sketch_id=sketch_id,
            scan_id=scan_id,
            params_schema=self.get_params_schema(),
            vault=vault,
            params=params,
        )

    @classmethod
    def get_params_schema(cls) -> List[Dict[str, Any]]:
        """Declare optional parameters for this enricher."""
        return [
            {
                "name": "IP2LOCATION_API_KEY",
                "type": "vaultSecret",
                "description": (
                    "Optional IP2Location.io API key. Keyless requests are limited to "
                    "1,000 queries per day; a free API key increases the limit to 50,000/month."
                ),
                "required": False,
            },
        ]

    @classmethod
    def name(cls) -> str:
        return "ip_to_ip2location"

    @classmethod
    def category(cls) -> str:
        return "Ip"

    @classmethod
    def key(cls) -> str:
        return "address"

    async def scan(self, data: List[Ip]) -> List[Ip]:
        results: List[Ip] = []
        api_key = self.get_secret(
            "IP2LOCATION_API_KEY", os.getenv("IP2LOCATION_API_KEY")
        )
        for ip in data:
            geo_data = self.get_location_data(ip.address, api_key=api_key)
            if not geo_data:
                continue
            ip.latitude = geo_data.get("latitude")
            ip.longitude = geo_data.get("longitude")
            ip.country = geo_data.get("country")
            ip.city = geo_data.get("city")
            ip.isp = geo_data.get("isp")
            results.append(ip)
        return results

    def postprocess(self, results: List[Ip], original_input: List[Ip]) -> List[Ip]:
        """Update IP nodes in Neo4j with geolocation information."""
        if self._graph_service:
            for ip in results:
                self.create_node(ip)
                self.log_graph_message(
                    f"Geolocated {ip.address} to {ip.city}, {ip.country} "
                    f"(lat: {ip.latitude}, lon: {ip.longitude})"
                )
        return results

    def get_location_data(
        self, address: str, api_key: Optional[str] = None
    ) -> Dict[str, Any]:
        """Fetch geolocation data for an IP address from IP2Location.io."""
        params: Dict[str, str] = {"ip": address}
        if api_key and api_key.strip():
            params["key"] = api_key.strip()

        try:
            response = requests.get(IP2LOCATION_API_URL, params=params, timeout=10)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict) or "error" in data:
                return {}
            if not data.get("country_code") and not data.get("country_name"):
                return {}
            return {
                "latitude": data.get("latitude"),
                "longitude": data.get("longitude"),
                "country": data.get("country_name"),
                "city": data.get("city_name"),
                "isp": data.get("isp") or data.get("as"),
            }
        except Exception:
            return {}
