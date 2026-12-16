/**
 * Peak passive OSINT live feeds:
 *  - ew-jamming   (ADS-B NIC/NACp GNSS integrity hexes)
 *  - air-special  (Emergency squawks 7700/7600, ISR & tanker orbits, PIA)
 *  - ioda-outages (CAIDA IODA country connectivity outages)
 *  - ixps         (TeleGeography cable landings & PeeringDB IXP facilities)
 *  - firms-thermal (NASA FIRMS 24h orbital thermal clusters)
 *  - ais-anomalies (Derived maritime spoofing jumps, cable loitering, STS rendezvous)
 */
import { fmtTime, getJson, HOUR, MIN } from '@/live/helpers';
import { useLiveStore } from '@/live/liveStore';
import type { FeedContext, FeedResult, LiveEntity, LiveFeedDef, LiveLine } from '@/live/types';
import { runMaritimeAnomalies } from '@/workers/runSpatialTask';

const LIVE_BASE = `${import.meta.env.BASE_URL}live/`;

async function scheduledOptional<T>(file: string, signal: AbortSignal): Promise<T | null> {
  try {
    return await getJson<T>(`${LIVE_BASE}${file}`, signal, { cache: 'no-cache' });
  } catch {
    return null;
  }
}

export type EwRow = [string, number, number, number, number, number, number];
export function parseEwRows(rows: EwRow[], timeSec?: number): LiveEntity[] {
  return rows.map(([id, lng, lat, deg, tot, minNic, pct]) => ({
    id,
    lng,
    lat,
    t: timeSec ? timeSec * 1000 : Date.now(),
    label: `GNSS Interference Zone (${pct}%)`,
    sub: `${deg}/${tot} aircraft degraded · min NIC ${minNic}`,
    color: pct >= 70 ? '#D94841' : '#E07A38',
    size: Math.min(1, 0.35 + pct / 130),
    props: [
      ['Degraded aircraft', `${deg} of ${tot} (${pct}%)`],
      ['Minimum NIC', String(minNic)],
      ['Cell center', `${lat.toFixed(2)}°, ${lng.toFixed(2)}°`],
    ],
  }));
}

async function fetchEwJamming({ signal }: FeedContext): Promise<FeedResult> {
  const d = await scheduledOptional<{ time: number; rows: EwRow[] }>('ew_jamming.json', signal);
  if (!d) return { entities: [] };
  return { entities: parseEwRows(d.rows, d.time), sourceTime: d.time * 1000 };
}

export type SpecialAirRow = [string, string, number, number, number | null, number | null, number | null, string, string, string];
export function parseSpecialAirRows(rows: SpecialAirRow[], timeSec?: number): LiveEntity[] {
  return rows.map(([hex, callsign, lng, lat, altM, gsMs, hdg, sqk, acType, role]) => {
    const color = role === 'EMERGENCY_7700' ? '#E05252' : role === 'NORDO_7600' ? '#E07A38' : role === 'ISR' ? '#C785C8' : '#D99B38';
    return {
      id: hex,
      lng,
      lat,
      altKm: altM != null ? altM / 1000 : undefined,
      heading: hdg ?? undefined,
      speedKts: gsMs != null ? gsMs * 1.94384 : undefined,
      t: timeSec ? timeSec * 1000 : Date.now(),
      label: callsign || hex,
      sub: `${role}${acType ? ` · ${acType}` : ''}${sqk ? ` · sqk ${sqk}` : ''}`,
      color,
      size: role.startsWith('EMERGENCY') ? 0.9 : 0.7,
      props: [
        ['Role / alert', role],
        ['ICAO24', hex],
        ['Squawk', sqk || '—'],
        ['Type', acType || '—'],
        ['Altitude', altM != null ? `${Math.round(altM * 3.28084).toLocaleString()} ft` : '—'],
      ],
      url: `https://globe.adsb.lol/?icao=${encodeURIComponent(hex)}`,
    };
  });
}

async function fetchSpecialAir({ signal }: FeedContext): Promise<FeedResult> {
  const d = await scheduledOptional<{ time: number; rows: SpecialAirRow[] }>('special_air.json', signal);
  if (!d) return { entities: [] };
  return { entities: parseSpecialAirRows(d.rows, d.time), sourceTime: d.time * 1000 };
}

export type IodaRow = [string, string, string, string, number, number];
export function parseIodaRows(rows: IodaRow[], geo: FeedContext['geo']): LiveEntity[] {
  const entities: LiveEntity[] = [];
  for (const [cc, name, ds, level, dropPct, ts] of rows) {
    const c = geo.byId.get(cc);
    if (!c) continue;
    entities.push({
      id: `ioda:${cc}`,
      lng: c.anchor[0],
      lat: c.anchor[1],
      t: ts * 1000,
      label: `Internet Disruption: ${name || c.name}`,
      sub: `${level.toUpperCase()} · -${dropPct}% (${ds})`,
      color: level === 'critical' ? '#D94841' : '#D96B27',
      size: Math.min(1, 0.4 + dropPct / 120),
      props: [
        ['Country', cc],
        ['Severity', level],
        ['Signal drop', `${dropPct}%`],
        ['Datasource', ds],
        ['Observed', fmtTime(ts * 1000)],
      ],
      url: `https://ioda.inetintel.cc.gatech.edu/country/${encodeURIComponent(cc)}`,
    });
  }
  return entities;
}

async function fetchIodaOutages({ geo, signal }: FeedContext): Promise<FeedResult> {
  const d = await scheduledOptional<{ time: number; rows: IodaRow[] }>('ioda_outages.json', signal);
  if (d) return { entities: parseIodaRows(d.rows, geo), sourceTime: d.time * 1000 };
  // Browser fallback against CAIDA IODA v2 if CORS permits
  try {
    const until = Math.floor(Date.now() / 1000);
    const since = until - 24 * 3600;
    const raw = await getJson<{ data?: Array<{ entity?: { type?: string; code?: string; name?: string }; datasource?: string; level?: string; value?: number; historyValue?: number; time?: number }> }>(
      `https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from=${since}&until=${until}&limit=100`,
      signal,
    );
    const rows: IodaRow[] = [];
    for (const item of raw.data ?? []) {
      const code = item.entity?.code?.toUpperCase();
      if (item.entity?.type !== 'country' || !code || code.length !== 2) continue;
      const drop = item.historyValue && item.value != null && item.historyValue > 0 ? Math.max(0, Math.round((1 - item.value / item.historyValue) * 100)) : 25;
      rows.push([code, item.entity.name ?? code, item.datasource ?? 'ioda', item.level ?? 'warning', drop, item.time ?? until]);
    }
    return { entities: parseIodaRows(rows, geo), sourceTime: until * 1000 };
  } catch {
    return { entities: [] };
  }
}

type IxpRow = [string, string, string, string, number, number];
async function fetchIxps({ signal }: FeedContext): Promise<FeedResult> {
  const d = await scheduledOptional<{ time: number; rows: IxpRow[] }>('ixps.json', signal);
  if (!d) return { entities: [] };
  const entities: LiveEntity[] = d.rows.map(([id, name, kind, country, lng, lat]) => ({
    id,
    lng,
    lat,
    label: name,
    sub: kind === 'landing' ? `Cable landing · ${country}` : `IXP / DC facility · ${country}`,
    color: kind === 'landing' ? '#4FA3A5' : '#7898B8',
    size: kind === 'landing' ? 0.35 : 0.28,
    props: [
      ['Type', kind === 'landing' ? 'Submarine Cable Landing Station' : 'PeeringDB Facility'],
      ['Country', country || '—'],
    ],
  }));
  return { entities, sourceTime: d.time * 1000 };
}

type ThermalRow = [string, number, number, number, number, string, string];
async function fetchThermal({ signal }: FeedContext): Promise<FeedResult> {
  const d = await scheduledOptional<{ time: number; rows: ThermalRow[] }>('thermal.json', signal);
  if (!d) return { entities: [] };
  const entities: LiveEntity[] = d.rows.map(([id, lng, lat, frp, count, dn, ts]) => ({
    id,
    lng,
    lat,
    t: Date.parse(ts) || d.time * 1000,
    label: `Thermal Cluster (${frp} MW)`,
    sub: `${count} VIIRS detection${count > 1 ? 's' : ''} · ${dn === 'N' ? 'Night' : 'Day'}`,
    color: frp >= 50 ? '#D94841' : '#E07A38',
    size: Math.min(1, 0.28 + Math.log10(Math.max(1, frp)) / 3),
    props: [
      ['Max FRP', `${frp} MW`],
      ['Detections', String(count)],
      ['Pass', dn === 'N' ? 'Night' : 'Day'],
      ['Latest UTC', ts],
    ],
  }));
  return { entities, sourceTime: d.time * 1000 };
}

let cachedCables: LiveLine[] | null = null;
async function fetchAisAnomalies({ signal }: FeedContext): Promise<FeedResult> {
  const live = useLiveStore.getState().feeds;
  const ships = [...(live.ships?.data?.entities ?? []), ...(live['ships-baltic']?.data?.entities ?? [])];
  if (ships.length === 0) return { entities: [] };

  let cables = live.cables?.data?.lines ?? cachedCables ?? [];
  if (cables.length === 0) {
    const raw = await scheduledOptional<{ cables?: Array<{ id: string; name: string; coords: Array<Array<[number, number]>> }> }>('cables.json', signal);
    if (raw?.cables) {
      cables = raw.cables.map((c) => ({ id: c.id, label: c.name, coords: c.coords, props: [] }));
      cachedCables = cables;
    }
  }

  const inputs = ships.map((s) => ({
    id: s.id,
    label: s.label,
    lng: s.lng,
    lat: s.lat,
    speedKts: s.speedKts,
    shipType: s.shipType,
    prev: s.prevPos,
  }));
  const entities = await runMaritimeAnomalies(inputs, cables);
  return { entities };
}

export const OSINT_FEEDS: LiveFeedDef[] = [
  {
    id: 'ew-jamming',
    name: 'GPS / GNSS jamming (ADS-B NIC)',
    group: 'EW',
    description: 'Live electronic-warfare GNSS degradation cells computed from aircraft ADS-B NIC/NACp integrity drops.',
    shape: 'hex',
    color: '#D94841',
    intervalMs: 2 * MIN,
    transport: 'scheduled',
    defaultOn: true,
    attribution: { name: 'adsb.lol ADS-B telemetry', url: 'https://adsb.lol', license: 'ODbL 1.0' },
    caveat: 'NIC/NACp drops indicate GNSS interference or receiver geometry degradation, not confirmed jammer locations.',
    fetch: fetchEwJamming,
  },
  {
    id: 'air-special',
    name: 'Emergency squawks, ISR & tankers',
    group: 'Air',
    description: 'Aircraft squawking 7700/7600, privacy-ICAO (PIA) airframes, ISR platforms, and aerial refuelling tankers.',
    shape: 'plane',
    color: '#E05252',
    intervalMs: 2 * MIN,
    transport: 'scheduled',
    defaultOn: true,
    attribution: { name: 'adsb.lol squawk & PIA feeds', url: 'https://adsb.lol', license: 'ODbL 1.0' },
    fetch: fetchSpecialAir,
  },
  {
    id: 'ioda-outages',
    name: 'Internet blackouts (CAIDA IODA)',
    group: 'Cyber',
    description: 'Country-level internet outages detected across BGP, darknet telescope, and active probe drops.',
    shape: 'ring',
    color: '#D96B27',
    intervalMs: 5 * MIN,
    transport: 'scheduled',
    defaultOn: true,
    attribution: { name: 'CAIDA IODA (Georgia Tech)', url: 'https://ioda.inetintel.cc.gatech.edu', license: 'Open research data' },
    caveat: 'Placed at country center; outages may be sub-national or caused by power/cable faults rather than censorship.',
    fetch: fetchIodaOutages,
  },
  {
    id: 'ixps',
    name: 'IXPs & cable landing stations',
    group: 'Infrastructure',
    description: 'Physical submarine cable landing points and PeeringDB internet exchange facilities.',
    shape: 'diamond',
    color: '#4FA3A5',
    intervalMs: 12 * HOUR,
    transport: 'scheduled',
    defaultOn: false,
    attribution: { name: 'TeleGeography & PeeringDB', url: 'https://www.peeringdb.com', license: 'Public metadata' },
    fetch: fetchIxps,
  },
  {
    id: 'firms-thermal',
    name: 'Orbital thermal anomalies (VIIRS)',
    group: 'Hazards',
    description: '24-hour NASA Suomi-NPP VIIRS infrared hotspots clustered by radiative power (MW).',
    shape: 'dot',
    color: '#E07A38',
    intervalMs: 10 * MIN,
    transport: 'scheduled',
    defaultOn: false,
    attribution: { name: 'NASA FIRMS', url: 'https://firms.modaps.eosdis.nasa.gov', license: 'U.S. public domain' },
    caveat: 'Includes wildfires, agricultural burning, and industrial gas flares alongside kinetic fires.',
    fetch: fetchThermal,
  },
  {
    id: 'ais-anomalies',
    name: 'Maritime anomalies (spoof / cable / STS)',
    group: 'Sea',
    description: 'Computed locally from AIS kinematics: >55 kn teleports, subsea cable loitering, and offshore STS transfers.',
    shape: 'diamond',
    color: '#E05252',
    intervalMs: 2 * MIN,
    transport: 'browser',
    defaultOn: true,
    attribution: { name: 'Ruster Core kinematic analytics', url: 'https://aisstream.io', license: 'Derived from AIS telemetry' },
    caveat: 'Slow speeds near cables can also reflect anchoring, fishing, or weather sheltering.',
    fetch: fetchAisAnomalies,
  },
];
