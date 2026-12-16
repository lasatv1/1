/**
 * Spatial, EW integrity, and maritime kinematic anomaly core (mirrors `ruster-core/src/lib.rs`).
 * Kept dependency-free so it runs identically in Web Workers, the browser main thread, and Vitest.
 */
import type { LiveEntity, LiveLine } from '@/live/types';

const EARTH_RADIUS_KM = 6371;
const KTS_TO_KMH = 1.852;

export function haversineKm(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const p1 = lat1 * toRad;
  const p2 = lat2 * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
}

export function pointToSegmentKm(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const kmPerDegLat = 111.32;
  const kmPerDegLng = Math.max(0.01, 111.32 * Math.cos((py * Math.PI) / 180));
  const axK = (ax - px) * kmPerDegLng;
  const ayK = (ay - py) * kmPerDegLat;
  const bxK = (bx - px) * kmPerDegLng;
  const byK = (by - py) * kmPerDegLat;
  const dx = bxK - axK;
  const dy = byK - ayK;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(axK, ayK);
  const t = Math.max(0, Math.min(1, -(axK * dx + ayK * dy) / lenSq));
  return Math.hypot(axK + t * dx, ayK + t * dy);
}

export function hexBin(lng: number, lat: number, cellDeg = 2.0): [number, number] {
  const r = Math.round(lat / cellDeg);
  const xOffset = ((r % 2) + 2) % 2 === 1 ? 0.5 * cellDeg : 0;
  const q = Math.round((lng - xOffset) / cellDeg);
  return [q, r];
}

export function hexCenter(q: number, r: number, cellDeg = 2.0): [number, number] {
  const xOffset = ((r % 2) + 2) % 2 === 1 ? 0.5 * cellDeg : 0;
  return [Math.max(-180, Math.min(180, q * cellDeg + xOffset)), Math.max(-89.9, Math.min(89.9, r * cellDeg))];
}

export interface EwSample {
  lng: number;
  lat: number;
  nic?: number | null;
  nacP?: number | null;
}

export interface EwCell {
  id: string;
  lng: number;
  lat: number;
  degraded: number;
  total: number;
  minNic: number;
  pct: number;
}

export function aggregateEwJammingCells(samples: EwSample[], cellDeg = 2.0, minAircraft = 2): EwCell[] {
  const bins = new Map<string, { q: number; r: number; degraded: number; total: number; minNic: number }>();
  for (const s of samples) {
    if (s.nic == null && s.nacP == null) continue;
    const [q, r] = hexBin(s.lng, s.lat, cellDeg);
    const key = `${q}:${r}`;
    const acc = bins.get(key) ?? { q, r, degraded: 0, total: 0, minNic: 11 };
    acc.total += 1;
    if ((s.nic != null && s.nic < 5) || (s.nacP != null && s.nacP < 6)) acc.degraded += 1;
    if (s.nic != null) acc.minNic = Math.min(acc.minNic, s.nic);
    bins.set(key, acc);
  }
  const out: EwCell[] = [];
  for (const [id, b] of bins) {
    if (b.total < minAircraft) continue;
    const pct = Math.round((b.degraded * 100) / b.total);
    if (pct >= 35) {
      const [lng, lat] = hexCenter(b.q, b.r, cellDeg);
      out.push({ id, lng, lat, degraded: b.degraded, total: b.total, minNic: b.minNic, pct });
    }
  }
  return out.sort((a, b) => b.pct - a.pct || b.degraded - a.degraded);
}

export interface ShipKinematicInput {
  id: string;
  label: string;
  lng: number;
  lat: number;
  speedKts?: number;
  shipType?: number;
  prev?: { lng: number; lat: number; dtSec: number };
}

export function extractCableSegments(lines: LiveLine[]): Array<[[number, number], [number, number]]> {
  const segs: Array<[[number, number], [number, number]]> = [];
  for (const line of lines) {
    for (const poly of line.coords) {
      for (let i = 0; i + 1 < poly.length; i++) {
        const a = poly[i];
        const b = poly[i + 1];
        if (a && b) segs.push([a, b]);
      }
    }
  }
  return segs;
}

/** Detects AIS spoofing jumps, subsea cable loitering, and dark offshore STS transfers. */
export function detectMaritimeAnomalies(ships: ShipKinematicInput[], cableLines: LiveLine[]): LiveEntity[] {
  const out: LiveEntity[] = [];
  const segs = extractCableSegments(cableLines);

  for (const s of ships) {
    if (s.prev && s.prev.dtSec >= 30) {
      const distKm = haversineKm(s.prev.lng, s.prev.lat, s.lng, s.lat);
      const impliedKts = distKm / KTS_TO_KMH / (s.prev.dtSec / 3600);
      if (impliedKts > 55) {
        out.push({
          id: `spoof:${s.id}`,
          lng: s.lng,
          lat: s.lat,
          label: `AIS Spoof Jump: ${s.label}`,
          sub: `${Math.round(impliedKts)} kn implied teleport`,
          color: '#E05252',
          size: 0.75,
          props: [
            ['Anomaly', 'AIS Position Teleport / Spoofing'],
            ['MMSI', s.id],
            ['Implied speed', `${Math.round(impliedKts)} kn`],
            ['Jump distance', `${distKm.toFixed(1)} km`],
          ],
        });
      }
    }

    if (s.speedKts != null && s.speedKts <= 2.0 && segs.length > 0) {
      let minDist = Number.POSITIVE_INFINITY;
      for (const [a, b] of segs) {
        // Quick bbox reject (~0.1 deg ~ 11 km) before tangent math
        if (Math.abs(s.lat - a[1]) > 1.5 && Math.abs(s.lat - b[1]) > 1.5) continue;
        const d = pointToSegmentKm(s.lng, s.lat, a[0], a[1], b[0], b[1]);
        if (d < minDist) minDist = d;
      }
      if (minDist <= 3.5) {
        out.push({
          id: `cable:${s.id}`,
          lng: s.lng,
          lat: s.lat,
          label: `Cable Loiter: ${s.label}`,
          sub: `${s.speedKts.toFixed(1)} kn · ${minDist.toFixed(1)} km from cable`,
          color: '#E07A38',
          size: 0.8,
          props: [
            ['Anomaly', 'Subsea Cable Proximity Loitering'],
            ['MMSI', s.id],
            ['Speed', `${s.speedKts.toFixed(1)} kn`],
            ['Cable distance', `${minDist.toFixed(2)} km`],
          ],
        });
      }
    }
  }

  const slowCargo = ships.filter((s) => s.speedKts != null && s.speedKts <= 1.5 && s.shipType != null && s.shipType >= 70 && s.shipType <= 89);
  for (let i = 0; i < slowCargo.length; i++) {
    const a = slowCargo[i]!;
    for (let j = i + 1; j < slowCargo.length; j++) {
      const b = slowCargo[j]!;
      if (a.id === b.id || Math.abs(a.lat - b.lat) > 0.05 || Math.abs(a.lng - b.lng) > 0.05) continue;
      const d = haversineKm(a.lng, a.lat, b.lng, b.lat);
      if (d <= 0.3) {
        out.push({
          id: `sts:${a.id}:${b.id}`,
          lng: (a.lng + b.lng) / 2,
          lat: (a.lat + b.lat) / 2,
          label: `Dark STS Rendezvous`,
          sub: `${a.label} ↔ ${b.label} (${Math.round(d * 1000)} m)`,
          color: '#D94841',
          size: 0.85,
          props: [
            ['Anomaly', 'Possible Ship-to-Ship (STS) Transfer'],
            ['Vessel A', `${a.label} (${a.id})`],
            ['Vessel B', `${b.label} (${b.id})`],
            ['Separation', `${Math.round(d * 1000)} m`],
          ],
        });
      }
    }
  }

  return out;
}
