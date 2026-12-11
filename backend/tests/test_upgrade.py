"""Tests for code added in the upgrade: feed health endpoint and ransomware.live adapter."""
import os

os.environ["CTA_ENABLE_KEYLESS_SOURCES"] = "false"

from datetime import UTC, datetime  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402

from app.config import Settings, get_settings  # noqa: E402
from app.intelligence.adapters.ransomware import RansomwareLiveAdapter  # noqa: E402
from app.intelligence.enrichment.geoip import GeoEnricher  # noqa: E402
from app.main import create_app  # noqa: E402
from app.store import MemoryStore  # noqa: E402

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


def test_feed_health_endpoint_returns_every_source():
    os.environ.pop("CTA_REDIS_URL", None)
    get_settings.cache_clear()
    with TestClient(create_app()) as c:
        r = c.get("/api/health/feeds")
        assert r.status_code == 200
        feeds = r.json()["feeds"]
        assert feeds and {"id", "name", "status", "lastSync", "recordCount", "detail", "stale"} <= set(feeds[0])
        assert any(f["id"] == "ransomware-live" for f in feeds)
        assert all(f["stale"] is False for f in feeds)  # not_configured is never "stale"


def adapter():
    return RansomwareLiveAdapter(Settings(), GeoEnricher(None))


def test_ransomware_normalize_valid_record_is_claim_with_victim_country_only():
    raw = [{"victim": "Example Corp", "group": "lockbit3", "country": "de",
            "attackdate": "2026-11-30 08:00:00", "url": "https://www.ransomware.live/id/x"}]
    batch = adapter().normalize(raw, NOW)
    assert batch.skipped == 0 and len(batch.events) == 1
    e = batch.events[0]
    assert e.dst_country == "DE" and e.src_country is None  # never attributes attacker origin
    assert e.basis == "attribution_claim" and e.category == "ransomware" and 0 <= e.confidence <= 100
    assert e.source_record_id == "lockbit3:Example Corp" and e.references == ["https://www.ransomware.live/id/x"]
    # Stable ID: re-ingesting the same claim gives the same event.
    assert adapter().normalize(raw, NOW).events[0].id == e.id


def test_ransomware_normalize_skips_bad_rows_and_bad_format():
    raw = [{"victim": "", "country": "US", "attackdate": "2026-11-30"},
           {"victim": "X", "country": "ZZ", "attackdate": "2026-11-30"},
           {"victim": "X", "country": "US"},
           "not-a-dict",
           {"victim": "Y", "country": "US", "discovered": "2026-11-29", "post_url": "javascript:alert(1)"}]
    batch = adapter().normalize(raw, NOW)
    assert batch.skipped == 4 and len(batch.events) == 1
    assert batch.events[0].references == []  # non-https refs dropped
    assert adapter().normalize({"error": "x"}, NOW).detail == "Unexpected feed format"


def test_ransomware_events_store_and_never_form_arcs():
    from app.intelligence.aggregation.relationships import aggregate

    batch = adapter().normalize([{"victim": "A", "group": "g", "country": "FR", "attackdate": "2026-11-30"}], NOW)
    store = MemoryStore(retention_days=3650)
    assert store.upsert_events(batch.events) == 1
    assert aggregate(batch.events) == []


def test_urlhaus_normalize_filters_non_ip_and_keeps_provenance():
    from app.intelligence.adapters.urlhaus import UrlhausAdapter

    class FakeGeo(GeoEnricher):
        def country(self, ip: str | None) -> str | None:
            return "DE" if ip == "8.8.4.4" else None

    raw = {
        "urls": [
            {
                "id": "101",
                "date_added": "2026-11-30 10:00:00",
                "host": "8.8.4.4",
                "url": "http://8.8.4.4/payload.bin",
                "url_status": "online",
                "threat": "malware_download",
                "tags": ["mirai"],
                "urlhaus_reference": "https://urlhaus.abuse.ch/url/101/",
            },
            {
                "id": "102",
                "date_added": "2026-11-30 10:00:00",
                "host": "evil.example",  # hostname, not IP: skipped
                "url": "http://evil.example/payload.bin",
            },
        ]
    }
    batch = UrlhausAdapter(Settings(), FakeGeo(None)).normalize(raw, NOW)
    assert batch.skipped == 1 and len(batch.events) == 1
    e = batch.events[0]
    assert e.src_country == "DE" and e.category == "botnet" and e.severity == "high"
    assert e.references == ["https://urlhaus.abuse.ch/url/101/"]


def test_livefeeds_opensky_adsblol_and_cables_with_mock_transport():
    import httpx

    from app import livefeeds

    def handler(request: httpx.Request) -> httpx.Response:
        if "opensky" in str(request.url):
            return httpx.Response(200, json={
                "time": 1700000000,
                "states": [
                    ["abc123", "CALL1 ", "US", 0, 0, -73.9, 40.7, 10000, False, 250.0, 90.0, 0, None, 10200],
                    ["gnd999", "GND1", "US", 0, 0, -73.9, 40.7, 0, True, 0, 0, 0, None, 0],
                ],
            })
        if "adsb.lol" in str(request.url):
            return httpx.Response(200, json={
                "now": 1700000000000,
                "ac": [
                    {"hex": "ae1234", "flight": "RCH01 ", "lat": 51.5, "lon": -0.1, "alt_baro": 30000, "gs": 400, "track": 180, "t": "C17"},
                    {"hex": "ae0000", "lat": 51.5, "lon": -0.1, "alt_baro": "ground"},
                ],
            })
        return httpx.Response(200, json={
            "features": [
                {"properties": {"id": "c1", "name": "Test Cable"}, "geometry": {"type": "LineString", "coordinates": [[-10.1234, 50.5678], [-5.0, 48.0]]}},
            ]
        })

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        sky = livefeeds.opensky(client)
        assert len(sky["rows"]) == 1 and sky["rows"][0][1] == "CALL1"
        mil = livefeeds.adsblol_military(client)
        assert len(mil["rows"]) == 1 and mil["rows"][0][1] == "RCH01"
        cab = livefeeds.cables(client)
        assert len(cab["cables"]) == 1 and cab["cables"][0]["coords"][0][0] == [-10.12, 50.57]


def test_investigations_api_auth_crud_and_stix(monkeypatch):
    monkeypatch.setenv("CTA_API_TOKENS", "tok-alpha,tok-beta")
    os.environ.pop("CTA_REDIS_URL", None)
    get_settings.cache_clear()
    with TestClient(create_app()) as c:
        assert c.get("/api/investigations").json() == []
        # Missing / wrong token rejected
        assert c.post("/api/investigations", json={"title": "Test", "target": {"country": "DE"}}).status_code == 401
        assert c.post("/api/investigations", headers={"Authorization": "Bearer wrong"}, json={"title": "Test", "target": {"country": "DE"}}).status_code == 403
        # Valid token creates, lists, exports STIX, deletes
        r = c.post(
            "/api/investigations",
            headers={"Authorization": "Bearer tok-alpha"},
            json={"title": "C2 cluster", "description": "Investigating DE", "target": {"country": "DE"}},
        )
        assert r.status_code == 201
        inv = r.json()
        assert inv["title"] == "C2 cluster" and inv["id"] == 1
        assert len(c.get("/api/investigations").json()) == 1
        stix = c.get(f"/api/investigations/{inv['id']}/stix")
        assert stix.status_code == 200 and stix.json()["type"] == "bundle"
        assert stix.json()["objects"][0]["type"] == "note"
        assert c.delete(f"/api/investigations/{inv['id']}", headers={"Authorization": "Bearer tok-beta"}).status_code == 204
        assert c.get("/api/investigations").json() == []
    monkeypatch.delenv("CTA_API_TOKENS", raising=False)
    get_settings.cache_clear()


def test_mitre_attack_and_relationship_confidence():
    from app.intelligence.adapters.mitre_attack import MitreAttackAdapter
    from app.intelligence.aggregation.relationships import aggregate
    from app.models import ThreatEvent

    raw = {
        "objects": [
            {
                "type": "intrusion-set",
                "id": "intrusion-set--1",
                "name": "APT28",
                "aliases": ["APT28", "Fancy Bear"],
                "created": "2017-05-31T21:31:52.748Z",
                "external_references": [{"source_name": "mitre-attack", "external_id": "G0007", "url": "https://attack.mitre.org/groups/G0007"}],
            },
            {"type": "intrusion-set", "id": "intrusion-set--2", "name": "Old", "revoked": True},
        ]
    }
    batch = MitreAttackAdapter(Settings(), GeoEnricher(None)).normalize(raw, NOW)
    assert batch.events == [] and batch.catalog and len(batch.catalog) == 1
    assert batch.catalog[0].id == "G0007" and batch.catalog[0].vendor == "Fancy Bear"

    ev = ThreatEvent(
        id="EVT-1", source_id="s1", source_record_id="r1", category="c2", severity="high", confidence=80,
        observed_at=NOW, first_seen=NOW, last_seen=NOW, collected_at=NOW, updated_at=NOW,
        src_country="DE", dst_country="US", basis="inferred", description="test",
    )
    rels = aggregate([ev], now=NOW)
    assert len(rels) == 1 and rels[0].confidence == 73  # round(80*0.7 + 7 + 10)
