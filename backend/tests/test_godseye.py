"""Tests for God's-eye OSINT feeds, EPSS adapter, and /api/live/frame relay."""
import os

os.environ["CTA_ENABLE_KEYLESS_SOURCES"] = "false"

from datetime import UTC, datetime  # noqa: E402

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import livefeeds  # noqa: E402
from app.config import Settings, get_settings  # noqa: E402
from app.intelligence.adapters.epss import EpssAdapter  # noqa: E402
from app.intelligence.enrichment.geoip import GeoEnricher  # noqa: E402
from app.main import create_app  # noqa: E402

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=UTC)


def test_epss_adapter_filters_low_probability_and_keeps_catalog():
    raw = {
        "data": [
            {"cve": "CVE-2026-1001", "epss": "0.875", "percentile": "0.992", "date": "2026-12-15"},
            {"cve": "CVE-2026-1002", "epss": "0.120", "percentile": "0.400", "date": "2026-12-15"},
        ]
    }
    batch = EpssAdapter(Settings(), GeoEnricher(None)).normalize(raw, NOW)
    assert batch.events == [] and batch.skipped == 1
    assert batch.catalog and len(batch.catalog) == 1
    assert batch.catalog[0].id == "CVE-2026-1001" and "87.5%" in batch.catalog[0].title


def test_new_livefeeds_with_mock_transport():
    def handler(request: httpx.Request) -> httpx.Response:
        u = str(request.url)
        if "adsb.lol/v2/mil" in u or "adsb.lol/v2/lat/" in u:
            return httpx.Response(200, json={
                "ac": [
                    {"hex": "aaa111", "lat": 56.0, "lon": 20.0, "alt_baro": 28000, "nic": 2, "nac_p": 3},
                    {"hex": "aaa222", "lat": 56.1, "lon": 20.1, "alt_baro": 30000, "nic": 3, "nac_p": 4},
                    {"hex": "aaa333", "lat": 56.0, "lon": 20.2, "alt_baro": 32000, "nic": 8, "nac_p": 9},
                ]
            })
        if "sqk/7700" in u:
            return httpx.Response(200, json={"ac": [{"hex": "bbb777", "flight": "MAYDAY1 ", "lat": 48.0, "lon": 2.0, "alt_baro": 15000, "gs": 300, "track": 90, "t": "A320"}]})
        if "sqk/7600" in u or "/v2/pia" in u:
            return httpx.Response(200, json={"ac": []})
        if "ioda.inetintel" in u:
            return httpx.Response(200, json={"data": [{"entity": {"type": "country", "code": "ir", "name": "Iran"}, "datasource": "bgp", "level": "critical", "value": 40, "historyValue": 100, "time": 1700000000}]})
        if "landing-point-geo" in u:
            return httpx.Response(200, json={"features": [{"geometry": {"type": "Point", "coordinates": [10.0, 54.0]}, "properties": {"id": "lp1", "name": "Kiel", "country": "DE"}}]})
        if "peeringdb" in u:
            return httpx.Response(200, json={"data": [{"id": 1, "name": "DE-CIX", "country": "DE", "latitude": 50.1, "longitude": 8.7}]})
        if "SUOMI_VIIRS" in u:
            csv_body = "latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,confidence,version,bright_ti5,frp,daynight\n48.0,37.8,330.0,0.4,0.4,2026-12-16,1030,N,high,2.0,295.0,45.2,D\n48.0,37.8,310.0,0.4,0.4,2026-12-16,1030,N,low,2.0,290.0,5.0,D\n"
            return httpx.Response(200, text=csv_body)
        return httpx.Response(404)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        ew = livefeeds.ew_jamming(client)
        assert len(ew["rows"]) == 1 and ew["rows"][0][3] == 2 and ew["rows"][0][4] == 3
        air = livefeeds.special_air(client)
        assert len(air["rows"]) == 1 and air["rows"][0][9] == "EMERGENCY_7700"
        ioda = livefeeds.ioda_outages(client)
        assert len(ioda["rows"]) == 1 and ioda["rows"][0][0] == "IR" and ioda["rows"][0][4] == 60
        ixps = livefeeds.ixps_and_landings(client)
        assert len(ixps["rows"]) == 2
        therm = livefeeds.firms_thermal(client)
        assert len(therm["rows"]) == 1 and therm["rows"][0][3] == 45.2


def test_live_frame_endpoint_validation():
    os.environ.pop("CTA_REDIS_URL", None)
    get_settings.cache_clear()
    with TestClient(create_app()) as c:
        r = c.get("/api/live/frame?bbox=-10,40,30,60")
        assert r.status_code == 200 and r.json()["ew_jamming"] == []
        assert c.get("/api/live/frame?bbox=bad").status_code == 400
        assert c.get("/api/live/frame?bbox=0,50,10,40").status_code == 400  # minLat > maxLat
