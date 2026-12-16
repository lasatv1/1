"""FIRST.org EPSS (Exploit Prediction Scoring System) top exploitable CVEs (keyless API).

Feed: https://api.first.org/data/v1/epss?order=!epss&limit=100
Non-geographic vulnerability prioritization catalog (listed alongside CISA KEV, never mapped).
"""
from __future__ import annotations

from datetime import datetime
from typing import Any

import httpx

from ...models import CatalogEntry
from ..normalizers.common import parse_ts
from .base import Adapter, NormalizedBatch


class EpssAdapter(Adapter):
    id = "first-epss"
    name = "FIRST.org EPSS High-Probability CVEs"
    url = "https://www.first.org/epss/"
    feed = "https://api.first.org/data/v1/epss?order=!epss&limit=100"
    categories = ["vulnerability"]
    attribution_method = "30-day exploitation probability scores (EPSS >= 50%); not geolocated, listed only"

    async def fetch(self, client: httpx.AsyncClient) -> Any:
        r = await client.get(self.feed)
        r.raise_for_status()
        return r.json()

    def normalize(self, raw: Any, collected_at: datetime) -> NormalizedBatch:
        batch = NormalizedBatch(catalog=[])
        for row in (raw or {}).get("data", []):
            if not isinstance(row, dict):
                batch.skipped += 1
                continue
            cve = str(row.get("cve") or "").strip().upper()
            try:
                epss = float(row.get("epss", 0))
                pct = float(row.get("percentile", 0)) * 100.0
            except (TypeError, ValueError):
                batch.skipped += 1
                continue
            if not cve.startswith("CVE-") or epss < 0.50:
                batch.skipped += 1
                continue
            epss_pct = epss * 100.0
            batch.catalog.append(  # type: ignore[union-attr]
                CatalogEntry(
                    id=cve,
                    title=f"{cve} — EPSS {epss_pct:.1f}% (P{pct:.0f})",
                    vendor="FIRST.org EPSS",
                    product=f"{epss_pct:.1f}% 30d exploit probability",
                    date_added=parse_ts(row.get("date")) or collected_at,
                    reference=f"https://nvd.nist.gov/vuln/detail/{cve}",
                )
            )
        batch.detail = f"{len(batch.catalog)} CVEs >= 50% EPSS"  # type: ignore[arg-type]
        return batch
