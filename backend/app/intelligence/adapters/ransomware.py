"""ransomware.live public victim disclosure feed adapter (keyless).

Maps disclosed ransomware victim organizations to their reported country (`dst_country`).
Never attributes attacker origin; only records the disclosed target country.
"""
from __future__ import annotations

from datetime import UTC, datetime
import hashlib
from typing import Any

import httpx

from ...models import ThreatEvent
from .base import Adapter, NormalizedBatch

FEED_URL = "https://api.ransomware.live/v2/recentvictims"


def _parse_dt(raw: str | None, fallback: datetime) -> datetime:
    if not raw:
        return fallback
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(raw[:26], fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    return fallback


class RansomwareLiveAdapter(Adapter):
    id = "ransomware-live"
    name = "ransomware.live"
    url = "https://www.ransomware.live"
    categories = ["ransomware"]
    attribution_method = "victim-disclosure-country"

    async def fetch(self, client: httpx.AsyncClient) -> list[dict[str, Any]]:
        r = await client.get(FEED_URL, timeout=self.settings.request_timeout_s)
        r.raise_for_status()
        data = r.json()
        return data if isinstance(data, list) else []

    def normalize(self, raw: list[dict[str, Any]], now: datetime) -> NormalizedBatch:
        events: list[ThreatEvent] = []
        skipped = 0
        for item in raw[:500]:
            if not isinstance(item, dict):
                skipped += 1
                continue
            raw_country = str(item.get("country") or "").strip().upper()
            country = raw_country if len(raw_country) == 2 and raw_country.isalpha() else None
            victim = str(item.get("victim") or item.get("post_title") or "").strip()
            group = str(item.get("group_name") or item.get("group") or "unknown").strip()
            if not country or not victim:
                skipped += 1
                continue
            published = _parse_dt(item.get("published") or item.get("discovered"), now)
            rec_id = f"{group}:{victim}:{published.date().isoformat()}"
            events.append(
                ThreatEvent(
                    id=hashlib.sha256(f"{self.id}:{rec_id}".encode()).hexdigest()[:24],
                    source_id=self.id,
                    source_record_id=rec_id,
                    category="ransomware",
                    severity="high",
                    confidence="medium",
                    basis="reported_target",
                    observed_at=published,
                    collected_at=now,
                    updated_at=now,
                    dst_country=country,
                    title=f"Ransomware disclosure: {victim} ({group})",
                    summary=f"Victim {victim} in {country} listed by {group}.",
                    tags=["ransomware", group],
                    references=[str(item["post_url"])] if item.get("post_url") else [],
                )
            )
        return NormalizedBatch(events=events, skipped=skipped)
