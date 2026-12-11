"""Static snapshot export: shape matches the API, provenance kept, no secrets leaked."""
import asyncio
import json
from datetime import UTC, datetime

import app.export as export_mod
from app.config import Settings
from app.intelligence.adapters.feodo import FeodoAdapter
from app.intelligence.enrichment.geoip import GeoEnricher
from app.store import MemoryStore


def test_export_writes_api_shaped_snapshot(tmp_path, monkeypatch):
    store = MemoryStore(retention_days=3650)
    now = datetime.now(UTC)
    raw = [{"ip_address": "8.8.4.4", "port": 443, "status": "online", "country": "US",
            "first_seen": now.strftime("%Y-%m-%d %H:%M:%S"), "last_online": now.strftime("%Y-%m-%d")}]
    store.upsert_events(FeodoAdapter(Settings(), GeoEnricher(None)).normalize(raw, now).events)
    monkeypatch.setattr(export_mod, "open_store", lambda settings: store)
    monkeypatch.setenv("CTA_OTX_API_KEY", "super-secret-key-value-123")
    export_mod.get_settings.cache_clear()

    meta = asyncio.run(export_mod.export(tmp_path, days=30, sync=False))

    assert meta["events"] == 1 and meta["schema"] == 1
    events = json.loads((tmp_path / "events.json").read_text())
    e = events["items"][0]
    assert e["sourceId"] == "abusech-feodo" and e["srcCountry"] == "US"  # camelCase, like the API
    assert {"sourceRecordId", "collectedAt", "observedAt", "references"} <= set(e)  # provenance kept
    assert json.loads((tmp_path / "meta.json").read_text())["generatedAt"].endswith("Z")
    for f in tmp_path.iterdir():
        assert "super-secret-key-value-123" not in f.read_text()
    assert not list(tmp_path.glob("*.tmp"))  # atomic writes leave no temp files
    export_mod.get_settings.cache_clear()


def test_encrypted_export_is_unreadable_without_the_login(tmp_path, monkeypatch):
    import pytest
    from cryptography.exceptions import InvalidTag

    from app.snapshot_crypto import decrypt_bundle

    store = MemoryStore(retention_days=3650)
    now = datetime.now(UTC)
    raw = [{"ip_address": "8.8.4.4", "port": 443, "status": "online", "country": "US",
            "first_seen": now.strftime("%Y-%m-%d %H:%M:%S"), "last_online": now.strftime("%Y-%m-%d")}]
    store.upsert_events(FeodoAdapter(Settings(), GeoEnricher(None)).normalize(raw, now).events)
    monkeypatch.setattr(export_mod, "open_store", lambda settings: store)
    monkeypatch.setenv("CTA_SITE_USER", "admin")
    monkeypatch.setenv("CTA_SITE_PASSWORD", "test-password")

    asyncio.run(export_mod.export(tmp_path, days=30, sync=False, encrypt=True))

    assert sorted(f.name for f in tmp_path.iterdir()) == ["data.enc", "meta.json"]  # no plaintext files
    meta = json.loads((tmp_path / "meta.json").read_text())
    assert meta["encrypted"] is True and meta["schema"] == 3 and meta["kdf"]["iterations"] >= 600_000
    assert len(meta["envelopes"]) == 1
    assert b"admin" not in (tmp_path / "meta.json").read_bytes()
    blob = (tmp_path / "data.enc").read_bytes()
    assert b"8.8.4.4" not in blob and b"test-password" not in blob and b"test-password" not in (tmp_path / "meta.json").read_bytes()
    bundle = decrypt_bundle(blob, "admin", "test-password", meta)
    assert bundle["events"]["items"][0]["srcIp"] == "8.8.4.4"
    with pytest.raises(InvalidTag):
        decrypt_bundle(blob, "admin", "wrong", meta)
    with pytest.raises(ValueError):
        decrypt_bundle(blob, "root", "test-password", meta)


def test_multi_user_envelope_encryption(tmp_path, monkeypatch):
    import pytest

    from app.snapshot_crypto import decrypt_bundle

    store = MemoryStore(retention_days=3650)
    now = datetime.now(UTC)
    raw = [{"ip_address": "8.8.4.4", "port": 443, "status": "online", "country": "US",
            "first_seen": now.strftime("%Y-%m-%d %H:%M:%S"), "last_online": now.strftime("%Y-%m-%d")}]
    store.upsert_events(FeodoAdapter(Settings(), GeoEnricher(None)).normalize(raw, now).events)
    monkeypatch.setattr(export_mod, "open_store", lambda settings: store)
    monkeypatch.setenv("CTA_SITE_USERS", "alice:alice-secret-123;bob:bob-secret-456")
    monkeypatch.delenv("CTA_SITE_USER", raising=False)
    monkeypatch.delenv("CTA_SITE_PASSWORD", raising=False)

    asyncio.run(export_mod.export(tmp_path, days=30, sync=False, encrypt=True))

    meta = json.loads((tmp_path / "meta.json").read_text())
    blob = (tmp_path / "data.enc").read_bytes()
    assert len(meta["envelopes"]) == 2
    assert decrypt_bundle(blob, "alice", "alice-secret-123", meta)["events"]["items"][0]["srcIp"] == "8.8.4.4"
    assert decrypt_bundle(blob, "bob", "bob-secret-456", meta)["events"]["items"][0]["srcIp"] == "8.8.4.4"
    with pytest.raises(ValueError):
        decrypt_bundle(blob, "charlie", "alice-secret-123", meta)
