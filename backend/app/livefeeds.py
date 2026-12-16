"""Publishes live-layer data for providers that browsers cannot call directly (no CORS).

    python -m app.livefeeds --out ../frontend/public/live

Run by the scheduled GitHub job (every 15 minutes). Each feed is independent: a provider
failure skips only that file and is recorded in status.json; nothing else is affected.

    flights.json   OpenSky Network state vectors (airborne aircraft worldwide)
    military.json  adsb.lol military-flagged aircraft
    cables.json    TeleGeography submarine cable routes (CC BY-NC-SA 3.0, non-commercial)
    conflict.json  GDELT 2.0 events coded as assault / fight / mass violence / protest,
                   rolling 24 h (merged with the previously published file)
    ships.json     AISStream global vessel positions with short trails (needs the free
                   CTA_AISSTREAM_API_KEY; skipped without it)

Trails and rolling windows need the previous run's output; CTA_PUBLISHED_BASE (the
public URL of the live/ folder) lets each run continue from what is already published.

Row format for aircraft (compact):
    [icao24, callsign, lng, lat, altitude_m|null, speed_m_s|null, heading_deg|null, country, type]
"""
from __future__ import annotations

import argparse
import asyncio
import calendar
import contextlib
import csv
import io
import json
import math
import os
import sys
import time
import zipfile
from pathlib import Path

import httpx

UA = "CyberThreatAtlas/0.1 (+threat-intel visualisation; scheduled, read-only)"


def _write(path: Path, data) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _r(x, nd=3):
    return round(x, nd) if isinstance(x, (int, float)) else None


def opensky(client: httpx.Client) -> dict:
    r = client.get("https://opensky-network.org/api/states/all")
    r.raise_for_status()
    d = r.json()
    rows = []
    for s in d.get("states") or []:
        lng, lat, on_ground = s[5], s[6], s[8]
        if lng is None or lat is None or on_ground:
            continue
        alt = s[13] if s[13] is not None else s[7]
        rows.append([s[0], (s[1] or "").strip(), _r(lng), _r(lat), _r(alt, 0), _r(s[9], 1), _r(s[10], 0), s[2] or "", ""])
    return {"time": d.get("time") or int(time.time()), "source": "OpenSky Network", "rows": rows}


def adsblol_military(client: httpx.Client) -> dict:
    r = client.get("https://api.adsb.lol/v2/mil")
    r.raise_for_status()
    d = r.json()
    rows = []
    for a in d.get("ac") or []:
        lat, lng = a.get("lat"), a.get("lon")
        alt_ft = a.get("alt_baro")
        if lat is None or lng is None or alt_ft == "ground":
            continue
        alt_m = alt_ft * 0.3048 if isinstance(alt_ft, (int, float)) else None
        gs_ms = a["gs"] / 1.94384 if isinstance(a.get("gs"), (int, float)) else None
        hdg = a.get("true_heading", a.get("track"))
        rows.append([a.get("hex", ""), (a.get("flight") or a.get("r") or "").strip(), _r(lng), _r(lat), _r(alt_m, 0), _r(gs_ms, 1), _r(hdg, 0), "", a.get("t") or ""])
    now = d.get("now")
    return {"time": int(now / 1000) if now else int(time.time()), "source": "adsb.lol", "rows": rows}


def cables(client: httpx.Client) -> dict:
    r = client.get("https://www.submarinecablemap.com/api/v3/cable/cable-geo.json")
    r.raise_for_status()
    out = []
    for f in r.json().get("features", []):
        g = f.get("geometry") or {}
        lines = g.get("coordinates") if g.get("type") == "MultiLineString" else [g.get("coordinates")] if g.get("type") == "LineString" else []
        coords = [[[round(p[0], 2), round(p[1], 2)] for p in line] for line in lines if line]
        if coords:
            p = f.get("properties") or {}
            out.append({"id": str(p.get("id") or p.get("feature_id") or len(out)), "name": p.get("name") or "Unnamed cable", "coords": coords})
    return {"time": int(time.time()), "source": "TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)", "cables": out}


def previous(client: httpx.Client, name: str) -> dict | None:
    """The currently published version of a file, to continue rolling windows/trails."""
    base = os.environ.get("CTA_PUBLISHED_BASE", "").rstrip("/")
    if not base.startswith("https://"):
        return None
    try:
        r = client.get(f"{base}/{name}")
        return r.json() if r.status_code == 200 and "json" in r.headers.get("content-type", "") else None
    except Exception:
        return None


# CAMEO root codes: 14 protest, 18 assault, 19 fight, 20 unconventional mass violence.
CONFLICT_ROOTS = {"14": "Protest", "18": "Assault", "19": "Fighting", "20": "Mass violence"}
CONFLICT_WINDOW_S = 24 * 3600
CONFLICT_CAP = 4000


def gdelt_conflict(client: httpx.Client) -> dict:
    idx = client.get("https://data.gdeltproject.org/gdeltv2/lastupdate.txt")
    idx.raise_for_status()
    listed = idx.text.split("\n")[0].split()[-1]
    # GDELT announces a new 15-minute slice shortly before the file is actually served, so
    # if the newest slice 404s, fall back to the previous ones. Nothing is lost: the merged
    # 24 h window picks the newest slice up on the next run.
    stamp = listed.rsplit("/", 1)[-1].split(".")[0]  # e.g. 20261128124500
    base_t = calendar.timegm(time.strptime(stamp, "%Y%m%d%H%M%S"))
    z = None
    for back in range(4):
        slice_stamp = time.strftime("%Y%m%d%H%M%S", time.gmtime(base_t - back * 900))
        url = f"http://data.gdeltproject.org/gdeltv2/{slice_stamp}.export.CSV.zip"
        z = client.get(url, follow_redirects=True)
        if z.status_code == 200:
            break
    assert z is not None
    z.raise_for_status()
    now = int(time.time())
    events: dict[str, list] = {}
    with zipfile.ZipFile(io.BytesIO(z.content)) as zf:
        reader = csv.reader(io.TextIOWrapper(zf.open(zf.namelist()[0]), encoding="utf-8", errors="replace"), delimiter="\t")
        for r in reader:
            if len(r) < 61 or r[28] not in CONFLICT_ROOTS or not r[56] or not r[57]:
                continue
            try:
                lat, lng = float(r[56]), float(r[57])
                added = calendar.timegm(time.strptime(r[59], "%Y%m%d%H%M%S"))  # DATEADDED is UTC
            except ValueError:
                continue
            # [id, unix, root, code, actor1, actor2, place, lng, lat, goldstein, mentions, url]
            events[r[0]] = [r[0], added, r[28], r[26], r[6], r[16], r[52], round(lng, 3), round(lat, 3), float(r[30] or 0), int(r[31] or 0), r[60]]
    prev = previous(client, "conflict.json") or {}
    for e in prev.get("events", []):
        if now - e[1] <= CONFLICT_WINDOW_S:
            events.setdefault(e[0], e)
    rows = sorted(events.values(), key=lambda e: e[1], reverse=True)[:CONFLICT_CAP]
    return {"time": now, "source": "GDELT 2.0 Event Database", "window_s": CONFLICT_WINDOW_S, "events": rows}


AIS_COLLECT_S = 90
TRAIL_POINTS = 8
TRAIL_MAX_AGE_S = 6 * 3600


async def _ais_collect(key: str) -> dict[int, dict]:
    import websockets  # noqa: PLC0415

    ships: dict[int, dict] = {}
    sub = {"APIKey": key, "BoundingBoxes": [[[-90, -180], [90, 180]]], "FilterMessageTypes": ["PositionReport", "ShipStaticData"]}
    deadline = time.time() + AIS_COLLECT_S
    # compression=None: AISStream stalls the handshake when permessage-deflate is offered.
    async with websockets.connect("wss://stream.aisstream.io/v0/stream", open_timeout=40, max_size=2**20, compression=None) as ws:
        await ws.send(json.dumps(sub))
        while time.time() < deadline:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=max(0.1, deadline - time.time()))
            except TimeoutError:
                break
            m = json.loads(raw)
            meta = m.get("MetaData") or {}
            mmsi = meta.get("MMSI")
            if not mmsi:
                continue
            s = ships.setdefault(mmsi, {"name": (meta.get("ShipName") or "").strip()})
            if m.get("MessageType") == "PositionReport":
                pr = m["Message"]["PositionReport"]
                if abs(pr.get("Latitude", 91)) <= 90 and abs(pr.get("Longitude", 181)) <= 180:
                    s.update(lat=round(pr["Latitude"], 4), lng=round(pr["Longitude"], 4), sog=pr.get("Sog"), cog=pr.get("Cog"),
                             hdg=pr.get("TrueHeading") if pr.get("TrueHeading", 511) != 511 else None, nav=pr.get("NavigationalStatus"))
            elif m.get("MessageType") == "ShipStaticData":
                sd = m["Message"]["ShipStaticData"]
                s.update(type=sd.get("Type"), dest=(sd.get("Destination") or "").strip(), callsign=(sd.get("CallSign") or "").strip())
    return ships


def aisstream_ships(client: httpx.Client) -> dict:
    key = os.environ.get("CTA_AISSTREAM_API_KEY", "").strip()
    if not key:
        raise RuntimeError("CTA_AISSTREAM_API_KEY not set (free key from aisstream.io)")
    seen = asyncio.run(_ais_collect(key))
    now = int(time.time())
    prev = {r[0]: r for r in (previous(client, "ships.json") or {}).get("rows", [])}
    rows = []
    for mmsi, s in seen.items():
        if "lat" not in s:
            continue
        old = prev.get(mmsi)
        trail = [pt for pt in (old[9] if old else []) if now - pt[2] <= TRAIL_MAX_AGE_S]
        if old:
            trail.append([old[2], old[3], old[10]])
        # [mmsi, name, lng, lat, sog_kn, cog, heading, type, dest, trail[[lng,lat,t]], t]
        rows.append([mmsi, s.get("name") or (old[1] if old else ""), s["lng"], s["lat"], s.get("sog"), s.get("cog"), s.get("hdg"),
                     s.get("type", old[7] if old else None), s.get("dest") or (old[8] if old else ""), trail[-TRAIL_POINTS:], now])
    # Keep ships not heard this run (AIS is bursty) for up to an hour, so the map doesn't flicker.
    for mmsi, old in prev.items():
        if mmsi not in seen and now - old[10] <= 3600:
            rows.append(old)
    return {"time": now, "source": "AISStream.io", "rows": rows}


_EW_HOTSPOTS = (
    "https://api.adsb.lol/v2/mil",
    "https://api.adsb.lol/v2/lat/57/lon/20/dist/250",  # Baltic
    "https://api.adsb.lol/v2/lat/44/lon/34/dist/250",  # Black Sea
    "https://api.adsb.lol/v2/lat/34/lon/35/dist/250",  # Eastern Med
    "https://api.adsb.lol/v2/lat/26/lon/56/dist/250",  # Strait of Hormuz
    "https://api.adsb.lol/v2/lat/16/lon/42/dist/250",  # Red Sea
)

_TANKER_PREFIXES = ("KC", "K35", "K46", "A33", "MRTT", "IL78")
_ISR_PREFIXES = ("RQ4", "Q4", "RC135", "R135", "P8", "E3", "E8", "U2", "GLEX", "E7")


def _hex_bin(lng: float, lat: float, cell_deg: float = 2.0) -> tuple[int, int]:
    r = round(lat / cell_deg)
    x_offset = 0.5 * cell_deg if r % 2 == 1 else 0.0
    q = round((lng - x_offset) / cell_deg)
    return q, r


def _hex_center(q: int, r: int, cell_deg: float = 2.0) -> tuple[float, float]:
    x_offset = 0.5 * cell_deg if r % 2 == 1 else 0.0
    return max(-180.0, min(180.0, q * cell_deg + x_offset)), max(-89.9, min(89.9, r * cell_deg))


def ew_jamming(client: httpx.Client) -> dict:
    """Computes live GNSS/GPS jamming & spoofing cells from ADS-B NIC/NACp integrity."""
    seen: dict[str, dict] = {}
    for url in _EW_HOTSPOTS:
        with contextlib.suppress(Exception):
            r = client.get(url)
            if r.status_code == 200:
                for a in r.json().get("ac") or []:
                    hx = a.get("hex")
                    if hx and a.get("lat") is not None and a.get("lon") is not None and a.get("alt_baro") != "ground":
                        seen[str(hx)] = a

    bins: dict[tuple[int, int], list[int]] = {}  # [degraded, total, min_nic]
    for a in seen.values():
        nic = a.get("nic")
        nac_p = a.get("nac_p")
        if nic is None and nac_p is None:
            continue
        key = _hex_bin(float(a["lon"]), float(a["lat"]), 2.0)
        acc = bins.setdefault(key, [0, 0, 11])
        acc[1] += 1
        if (nic is not None and int(nic) < 5) or (nac_p is not None and int(nac_p) < 6):
            acc[0] += 1
        if nic is not None:
            acc[2] = min(acc[2], int(nic))

    rows = []
    for (q, r), (deg, tot, min_nic) in bins.items():
        if tot >= 2 and (deg / tot) >= 0.35:
            lng, lat = _hex_center(q, r, 2.0)
            pct = round((deg * 100) / tot)
            rows.append([f"{q}:{r}", round(lng, 3), round(lat, 3), deg, tot, min_nic, pct])
    rows.sort(key=lambda row: (row[6], row[3]), reverse=True)
    return {"time": int(time.time()), "source": "adsb.lol ADS-B NIC/NACp integrity", "rows": rows}


def _classify_special_role(ac: dict, squawk: str) -> str:
    if squawk == "7700":
        return "EMERGENCY_7700"
    if squawk == "7600":
        return "NORDO_7600"
    ac_type = str(ac.get("t") or "").upper()
    if any(ac_type.startswith(p) for p in _ISR_PREFIXES):
        return "ISR"
    if any(ac_type.startswith(p) for p in _TANKER_PREFIXES):
        return "TANKER"
    return "PIA"


def special_air(client: httpx.Client) -> dict:
    """Emergency squawks (7700/7600) and privacy-ICAO (PIA) / ISR / Tanker aircraft."""
    endpoints = (
        ("https://api.adsb.lol/v2/sqk/7700", "7700"),
        ("https://api.adsb.lol/v2/sqk/7600", "7600"),
        ("https://api.adsb.lol/v2/pia", ""),
    )
    by_hex: dict[str, tuple[dict, str]] = {}
    for url, sqk_hint in endpoints:
        with contextlib.suppress(Exception):
            r = client.get(url)
            if r.status_code == 200:
                for a in r.json().get("ac") or []:
                    hx = str(a.get("hex") or "").strip()
                    if not hx or a.get("lat") is None or a.get("lon") is None or a.get("alt_baro") == "ground":
                        continue
                    sqk = str(a.get("squawk") or sqk_hint or "")
                    by_hex[hx] = (a, sqk)
    rows = []
    for hx, (a, sqk) in by_hex.items():
        alt_ft = a.get("alt_baro")
        alt_m = alt_ft * 0.3048 if isinstance(alt_ft, (int, float)) else None
        gs_ms = a["gs"] / 1.94384 if isinstance(a.get("gs"), (int, float)) else None
        hdg = a.get("true_heading", a.get("track"))
        callsign = (a.get("flight") or a.get("r") or hx).strip()
        ac_type = str(a.get("t") or "")
        rows.append([hx, callsign, _r(a["lon"]), _r(a["lat"]), _r(alt_m, 0), _r(gs_ms, 1), _r(hdg, 0), sqk, ac_type, _classify_special_role(a, sqk)])
    return {"time": int(time.time()), "source": "adsb.lol squawk & PIA feeds", "rows": rows[:1000]}


def ioda_outages(client: httpx.Client) -> dict:
    """Country-level internet outage alerts from CAIDA IODA (last 24h)."""
    until = int(time.time())
    since = until - 24 * 3600
    r = client.get(f"https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from={since}&until={until}&limit=200")
    r.raise_for_status()
    payload = r.json()
    items = payload.get("data") if isinstance(payload, dict) else []
    best: dict[str, list] = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        ent = item.get("entity") or {}
        if ent.get("type") != "country":
            continue
        code = str(ent.get("code") or "").strip().upper()
        if len(code) != 2:
            continue
        level = str(item.get("level") or "").lower()
        val = item.get("value")
        hist = item.get("historyValue")
        drop_pct = 0
        if isinstance(val, (int, float)) and isinstance(hist, (int, float)) and hist > 0:
            drop_pct = max(0, min(100, round((1.0 - (val / hist)) * 100)))
        if level not in {"critical", "warning"} and drop_pct < 15:
            continue
        row = [code, str(ent.get("name") or code), str(item.get("datasource") or "ioda"), level or "warning", drop_pct, int(item.get("time") or until)]
        prev = best.get(code)
        if not prev or (level == "critical" and prev[3] != "critical") or drop_pct > prev[4]:
            best[code] = row
    rows = sorted(best.values(), key=lambda x: (x[3] == "critical", x[4]), reverse=True)
    return {"time": until, "source": "CAIDA IODA (Georgia Tech)", "rows": rows}


def ixps_and_landings(client: httpx.Client) -> dict:
    """Physical internet topology: submarine cable landing stations and PeeringDB facilities."""
    rows: list[list] = []
    with contextlib.suppress(Exception):
        r = client.get("https://www.submarinecablemap.com/api/v3/landing-point/landing-point-geo.json")
        if r.status_code == 200:
            for f in r.json().get("features") or []:
                g = f.get("geometry") or {}
                coords = g.get("coordinates")
                if g.get("type") == "Point" and isinstance(coords, list) and len(coords) >= 2:
                    p = f.get("properties") or {}
                    rows.append([f"lp:{p.get('id') or len(rows)}", str(p.get("name") or "Landing station"), "landing", str(p.get("country") or ""), _r(coords[0], 3), _r(coords[1], 3)])
    with contextlib.suppress(Exception):
        r = client.get("https://www.peeringdb.com/api/fac?status=ok&limit=600")
        if r.status_code == 200:
            for fac in r.json().get("data") or []:
                lat, lng = fac.get("latitude"), fac.get("longitude")
                if isinstance(lat, (int, float)) and isinstance(lng, (int, float)):
                    rows.append([f"pdb:{fac.get('id') or len(rows)}", str(fac.get("name") or "IXP Facility"), "ixp_facility", str(fac.get("country") or ""), _r(lng, 3), _r(lat, 3)])
    return {"time": int(time.time()), "source": "TeleGeography & PeeringDB", "rows": rows[:1500]}


def firms_thermal(client: httpx.Client) -> dict:
    """NASA FIRMS 24h Suomi-NPP VIIRS thermal anomalies clustered to 0.15 deg grid."""
    r = client.get("https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv", follow_redirects=True)
    r.raise_for_status()
    clusters: dict[tuple[int, int], list] = {}
    for row in csv.DictReader(io.StringIO(r.text)):
        conf = (row.get("confidence") or "").strip().lower()
        if conf in {"low", "l"}:
            continue
        with contextlib.suppress(ValueError, TypeError):
            lat = float(row["latitude"])
            lng = float(row["longitude"])
            frp = float(row.get("frp") or 0.0)
            if not (math.isfinite(lat) and math.isfinite(lng)):
                continue
            key = (round(lng / 0.15), round(lat / 0.15))
            ts = f"{row.get('acq_date', '')}T{(row.get('acq_time') or '0000').zfill(4)[:2]}:{(row.get('acq_time') or '0000').zfill(4)[2:]}Z"
            dn = str(row.get("daynight") or "D")
            cur = clusters.get(key)
            if not cur:
                clusters[key] = [round(lng, 3), round(lat, 3), round(frp, 1), 1, dn, ts]
            else:
                cur[2] = max(cur[2], round(frp, 1))
                cur[3] += 1
                if ts > cur[5]:
                    cur[5] = ts
    out = [[f"{k[0]}:{k[1]}", *v] for k, v in clusters.items()]
    out.sort(key=lambda x: (x[3], x[4]), reverse=True)
    return {"time": int(time.time()), "source": "NASA FIRMS VIIRS 24h", "rows": out[:2000]}


FEEDS = {
    "flights.json": opensky,
    "military.json": adsblol_military,
    "cables.json": cables,
    "conflict.json": gdelt_conflict,
    "ships.json": aisstream_ships,
    "ew_jamming.json": ew_jamming,
    "special_air.json": special_air,
    "ioda_outages.json": ioda_outages,
    "ixps.json": ixps_and_landings,
    "thermal.json": firms_thermal,
}


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.livefeeds", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out", required=True, type=Path)
    args = p.parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)
    status = {}
    with httpx.Client(timeout=45, headers={"User-Agent": UA}, follow_redirects=False) as client:
        for name, fn in FEEDS.items():
            started = time.time()
            try:
                data = fn(client)
                _write(args.out / name, data)
                n = len(data.get("rows") or data.get("cables") or data.get("events") or [])
                status[name] = {"ok": True, "count": n, "time": data["time"]}
                print(f"{name}: {n} items in {time.time() - started:.1f}s")
            except Exception as exc:  # one provider failing must not stop the others
                status[name] = {"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:160]}", "time": int(time.time())}
                print(f"{name}: FAILED {type(exc).__name__}: {str(exc)[:160]}", file=sys.stderr)
    _write(args.out / "status.json", status)
    return 0


if __name__ == "__main__":
    sys.exit(main())
