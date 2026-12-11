"""ransomware.live: public ransomware leak-site victim disclosures (keyless JSON API).

Feed: https://api.ransomware.live/v2/recentvictims
Each record is a *claim* by a ransomware group that it compromised an organisation in a
given country. That is a victim location, not attacker origin: events carry only
``dst_country`` and ``basis="attribution_claim"``, so they render as targets, never arcs.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

import httpx

from ...models import ThreatEvent
from ..normalizers.common import country, event_id, parse_ts
from .base import Adapter, NormalizedBatch

MAX_RECORDS = 500


class RansomwareLiveAdapter(Adapter):
    id = "ransomware-live"
    name = "ransomware.live"
    url = "https://www.ransomware.live/"
    feed = "https://api.ransomware.live/v2/recentvictims"
    categories = ["ransomware"]
    attribution_method = "Victim country as claimed on ransomware leak sites (claim, not verified attribution)"

    async def fetch(self, client: httpx.AsyncClient) -> Any:
        r = await client.get(self.feed)
        r.raise_for_status()
        return r.json()

    def normalize(self, raw: Any, collected_at: datetime) -> NormalizedBatch:
        batch = NormalizedBatch()
        if not isinstance(raw, list):
            batch.detail = "Unexpected feed format"
            return batch
        for row in raw[:MAX_RECORDS]:
            if not isinstance(row, dict):
                batch.skipped += 1
                continue
            cc = country(row.get("country"))
            victim = str(row.get("victim") or row.get("post_title") or "").strip()[:200]
            group = str(row.get("group") or row.get("group_name") or "unknown").strip()[:80]
            when = parse_ts(row.get("attackdate")) or parse_ts(row.get("discovered")) or parse_ts(row.get("published"))
            if not cc or not victim or not when:
                batch.skipped += 1
                continue
            record_id = f"{group}:{victim}"
            refs = [u for u in (row.get("url"), row.get("post_url")) if isinstance(u, str) and u.startswith("https://")]
            batch.events.append(
                ThreatEvent(
                    id=event_id(self.id, record_id),
                    source_id=self.id,
                    source_record_id=record_id,
                    category="ransomware",
                    severity="high",
                    confidence=60,  # unverified criminal claim
                    observed_at=when,
                    first_seen=when,
                    last_seen=when,
                    collected_at=collected_at,
                    updated_at=collected_at,
                    dst_country=cc,
                    basis="attribution_claim",
                    description=f"Ransomware group '{group}' claims a victim in {cc}: {victim}.",
                    references=refs[:3],
                )
            )
        return batch
