"""MITRE ATT&CK Enterprise threat groups catalog (keyless official STIX JSON).

Feed: https://raw.githubusercontent.com/mitre/cti/master/enterprise-attack/enterprise-attack.json
Stored as a non-geolocated catalog (listed in the UI, never mapped).
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

import httpx

from ...models import CatalogEntry
from ..normalizers.common import parse_ts
from .base import Adapter, NormalizedBatch


class MitreAttackAdapter(Adapter):
    id = "mitre-attack-groups"
    name = "MITRE ATT&CK Groups"
    url = "https://attack.mitre.org/groups/"
    feed = "https://raw.githubusercontent.com/mitre/cti/master/enterprise-attack/enterprise-attack.json"
    categories = ["malware"]
    attribution_method = "MITRE ATT&CK intrusion-set catalogue; not geolocated, listed only"

    async def fetch(self, client: httpx.AsyncClient) -> Any:
        r = await client.get(self.feed)
        r.raise_for_status()
        return r.json()

    def normalize(self, raw: Any, collected_at: datetime) -> NormalizedBatch:
        batch = NormalizedBatch(catalog=[])
        for obj in (raw or {}).get("objects", []):
            if not isinstance(obj, dict) or obj.get("type") != "intrusion-set" or obj.get("revoked") or obj.get("x_mitre_deprecated"):
                continue
            ext_refs = obj.get("external_references") or []
            mitre_ref = next((r for r in ext_refs if isinstance(r, dict) and r.get("source_name") == "mitre-attack"), {})
            gid = str(mitre_ref.get("external_id") or obj.get("id") or "")
            name = str(obj.get("name") or "").strip()
            if not gid or not name:
                batch.skipped += 1
                continue
            aliases = [a for a in (obj.get("aliases") or []) if isinstance(a, str) and a != name][:3]
            batch.catalog.append(  # type: ignore[union-attr]
                CatalogEntry(
                    id=gid,
                    title=name,
                    vendor=", ".join(aliases) if aliases else None,
                    product="Enterprise ATT&CK",
                    date_added=parse_ts(obj.get("created")),
                    reference=mitre_ref.get("url") if isinstance(mitre_ref.get("url"), str) else None,
                )
            )
        batch.catalog.sort(key=lambda e: e.id)  # type: ignore[union-attr]
        batch.detail = f"{len(batch.catalog)} ATT&CK groups"  # type: ignore[arg-type]
        return batch
