"""TTL-cached live telemetry relay for EW jamming, special aircraft, and IODA outages.

When the FastAPI backend is running with keyless sources enabled, GET /api/live/frame
serves fresh telemetry cached for at least 15s (so browsers never stampede upstream APIs)
and optionally filters spatially by viewport bounding box.
"""
from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from .livefeeds import ew_jamming, ioda_outages, special_air

RELAY_TTL_S = 15.0
_lock = asyncio.Lock()
_cached_at: float = 0.0
_cached_frame: dict[str, Any] = {"time": 0, "ew_jamming": [], "special_air": [], "ioda_outages": []}


def _in_bbox(lng: float, lat: float, bbox: tuple[float, float, float, float]) -> bool:
    min_lng, min_lat, max_lng, max_lat = bbox
    if min_lng <= max_lng:
        return min_lng <= lng <= max_lng and min_lat <= lat <= max_lat
    # Antimeridian wrap
    return (lng >= min_lng or lng <= max_lng) and min_lat <= lat <= max_lat


def _filter_rows(rows: list[list[Any]], lng_idx: int, lat_idx: int, bbox: tuple[float, float, float, float] | None) -> list[list[Any]]:
    if bbox is None:
        return rows
    out = []
    for r in rows:
        try:
            if _in_bbox(float(r[lng_idx]), float(r[lat_idx]), bbox):
                out.append(r)
        except (IndexError, TypeError, ValueError):
            continue
    return out


async def fetch_live_frame(enable_keyless: bool, bbox: tuple[float, float, float, float] | None = None) -> dict[str, Any]:
    global _cached_at, _cached_frame
    if not enable_keyless:
        return {"time": int(time.time()), "ew_jamming": [], "special_air": [], "ioda_outages": []}

    now = time.monotonic()
    if now - _cached_at >= RELAY_TTL_S:
        async with _lock:
            if time.monotonic() - _cached_at >= RELAY_TTL_S:
                def _pull() -> dict[str, Any]:
                    with httpx.Client(timeout=12.0, follow_redirects=False) as client:
                        ew = ew_jamming(client).get("rows", [])
                        air = special_air(client).get("rows", [])
                        try:
                            ioda = ioda_outages(client).get("rows", [])
                        except Exception:
                            ioda = []
                    return {"time": int(time.time()), "ew_jamming": ew, "special_air": air, "ioda_outages": ioda}

                _cached_frame = await asyncio.to_thread(_pull)
                _cached_at = time.monotonic()

    return {
        "time": _cached_frame["time"],
        "ew_jamming": _filter_rows(_cached_frame["ew_jamming"], 1, 2, bbox),
        "special_air": _filter_rows(_cached_frame["special_air"], 2, 3, bbox),
        "ioda_outages": _cached_frame["ioda_outages"],
    }
