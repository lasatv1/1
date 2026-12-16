/**
 * Cross-domain spatio-temporal OSINT correlation engine & Sitrep / STIX 2.1 exporters.
 * Groups multi-domain observations into actionable compound incidents with explicit provenance.
 */
import type { LiveEntity, LiveLine } from '@/live/types';
import type { ThreatEvent } from '@/types/intel';
import { extractCableSegments, haversineKm, pointToSegmentKm } from '@/lib/spatial/spatialCore';

export type FusionRule = 'cable_threat' | 'ew_airspace' | 'kinetic_thermal' | 'cyber_blackout';

export interface FusionIncident {
  id: string;
  rule: FusionRule;
  title: string;
  severity: 'critical' | 'high' | 'medium';
  confidence: number;
  lng: number;
  lat: number;
  country?: string;
  domains: string[];
  summary: string;
  evidence: Array<{ source: string; label: string }>;
  caveat: string;
  detectedAt: number;
}

export interface FusionInput {
  now: number;
  aisAnomalies: LiveEntity[];
  quakes: LiveEntity[];
  cables: LiveLine[];
  ewJamming: LiveEntity[];
  airMilitary: LiveEntity[];
  airSpecial: LiveEntity[];
  conflict: LiveEntity[];
  thermal: LiveEntity[];
  iodaOutages: LiveEntity[];
  dshield: LiveEntity[];
  ctiEvents: ThreatEvent[];
}

export function correlateFusion(input: FusionInput): FusionIncident[] {
  const incidents: FusionIncident[] = [];
  const cableSegs = extractCableSegments(input.cables);
  const outageCountries = new Map<string, LiveEntity>();
  for (const o of input.iodaOutages) {
    const cc = o.props.find(([k]) => k === 'Country')?.[1];
    if (cc) outageCountries.set(cc.toUpperCase(), o);
  }

  // F1: Subsea Infrastructure Threat (cable-loitering ship OR M5+ quake near cable)
  for (const anom of input.aisAnomalies) {
    if (!anom.id.startsWith('cable:')) continue;
    const nearOutage = input.iodaOutages.find((o) => haversineKm(anom.lng, anom.lat, o.lng, o.lat) <= 500);
    incidents.push({
      id: `f1:${anom.id}`,
      rule: 'cable_threat',
      title: `Subsea cable loitering (${anom.label.replace('Cable Loiter: ', '')})`,
      severity: nearOutage ? 'critical' : 'high',
      confidence: nearOutage ? 88 : 74,
      lng: anom.lng,
      lat: anom.lat,
      domains: nearOutage ? ['Sea', 'Infrastructure', 'Cyber'] : ['Sea', 'Infrastructure'],
      summary: nearOutage
        ? `Slow vessel near submarine cable coincides with active internet outage in ${nearOutage.label}.`
        : `Vessel speed dropped <= 2.0 kn within 3.5 km of a submarine cable route.`,
      evidence: [
        { source: 'AIS Kinematics', label: anom.sub ?? anom.label },
        ...(nearOutage ? [{ source: 'CAIDA IODA', label: nearOutage.sub ?? nearOutage.label }] : []),
      ],
      caveat: 'AIS speed drops also occur during routine anchoring, fishing, or weather sheltering.',
      detectedAt: input.now,
    });
  }

  if (cableSegs.length > 0) {
    for (const q of input.quakes) {
      const mag = Number(q.props.find(([k]) => k === 'Magnitude')?.[1] ?? 0);
      if (mag < 5.0) continue;
      let near = false;
      for (const [a, b] of cableSegs) {
        if (Math.abs(q.lat - a[1]) > 1.0 && Math.abs(q.lat - b[1]) > 1.0) continue;
        if (pointToSegmentKm(q.lng, q.lat, a[0], a[1], b[0], b[1]) <= 45) {
          near = true;
          break;
        }
      }
      if (near) {
        incidents.push({
          id: `f1:quake:${q.id}`,
          rule: 'cable_threat',
          title: `M${mag.toFixed(1)} seismic event near subsea cable`,
          severity: 'high',
          confidence: 80,
          lng: q.lng,
          lat: q.lat,
          domains: ['Hazards', 'Infrastructure'],
          summary: `${q.label} occurred within 45 km of mapped submarine cable infrastructure.`,
          evidence: [
            { source: 'USGS', label: q.label },
            { source: 'TeleGeography', label: 'Subsea cable corridor' },
          ],
          caveat: 'Proximity to a seabed cable does not confirm physical cable fault without operator telemetry.',
          detectedAt: input.now,
        });
      }
    }
  }

  // F2: EW + Airspace Escalation (GNSS jamming hex + military/ISR/emergency aircraft)
  const highValueAir = [...input.airSpecial, ...input.airMilitary];
  for (const hex of input.ewJamming) {
    const nearby = highValueAir.filter((a) => haversineKm(hex.lng, hex.lat, a.lng, a.lat) <= 280);
    if (nearby.length === 0) continue;
    const sample = nearby[0]!;
    incidents.push({
      id: `f2:${hex.id}`,
      rule: 'ew_airspace',
      title: `EW jamming zone with ${nearby.length} military/special aircraft`,
      severity: nearby.some((a) => a.sub?.includes('7700')) ? 'critical' : 'high',
      confidence: 82,
      lng: hex.lng,
      lat: hex.lat,
      domains: ['EW', 'Air'],
      summary: `${hex.sub ?? hex.label} overlaps airspace active with ${nearby.length} tracked military/special platform(s) (e.g. ${sample.label}).`,
      evidence: [
        { source: 'ADS-B NIC/NACp', label: hex.sub ?? hex.label },
        { source: 'adsb.lol', label: `${sample.label} (${sample.sub ?? 'aircraft'})` },
      ],
      caveat: 'ADS-B NIC drops indicate GNSS degradation or receiver geometry issues, not confirmed military jamming emitters.',
      detectedAt: input.now,
    });
  }

  // F3: Kinetic + Orbital Thermal Confirmation (GDELT conflict + VIIRS FRP >= 20 MW)
  const highThermal = input.thermal.filter((t) => Number(t.props.find(([k]) => k === 'Max FRP')?.[1]?.replace(' MW', '') ?? 0) >= 20);
  const seenF3 = new Set<string>();
  for (const c of input.conflict) {
    const hit = highThermal.find((t) => Math.abs(c.lat - t.lat) < 0.4 && haversineKm(c.lng, c.lat, t.lng, t.lat) <= 25);
    if (!hit || seenF3.has(hit.id)) continue;
    seenF3.add(hit.id);
    incidents.push({
      id: `f3:${hit.id}`,
      rule: 'kinetic_thermal',
      title: `Conflict report corroborated by orbital thermal hit`,
      severity: 'high',
      confidence: 79,
      lng: hit.lng,
      lat: hit.lat,
      domains: ['Conflict', 'Hazards'],
      summary: `${c.label} reported within 25 km of NASA FIRMS thermal anomaly (${hit.sub ?? hit.label}).`,
      evidence: [
        { source: 'GDELT 2.0', label: c.label },
        { source: 'NASA FIRMS VIIRS', label: hit.sub ?? hit.label },
      ],
      caveat: 'Thermal detections can also originate from industrial flares, agricultural burning, or wildfires.',
      detectedAt: input.now,
    });
  }

  // F4: Coordinated Cyber-Outage (IODA outage + >= 2 high/critical CTI events or DShield attackers)
  for (const [cc, outage] of outageCountries) {
    const matchingCti = input.ctiEvents.filter((e) => (e.srcCountry === cc || e.dstCountry === cc) && (e.severity === 'critical' || e.severity === 'high'));
    const matchingDshield = input.dshield.filter((d) => d.props.some(([k, v]) => k === 'Country' && v.toUpperCase() === cc));
    if (matchingCti.length >= 2 || matchingDshield.length >= 1) {
      incidents.push({
        id: `f4:${cc}`,
        rule: 'cyber_blackout',
        title: `Connectivity drop + cyber activity (${cc})`,
        severity: 'critical',
        confidence: 75,
        lng: outage.lng,
        lat: outage.lat,
        country: cc,
        domains: ['Cyber'],
        summary: `Active IODA outage alert in ${cc} coincides with ${matchingCti.length} high/critical CTI observations and ${matchingDshield.length} DShield top attacker(s).`,
        evidence: [
          { source: 'CAIDA IODA', label: outage.sub ?? outage.label },
          { source: 'CTI / DShield', label: `${matchingCti.length} CTI + ${matchingDshield.length} DShield` },
        ],
        caveat: 'Temporal overlap in the same country does not prove causation between outage and cyber indicators.',
        detectedAt: input.now,
      });
    }
  }

  return incidents.sort((a, b) => b.confidence - a.confidence);
}

export function incidentToMarkdownSitrep(inc: FusionIncident): string {
  const ts = new Date(inc.detectedAt).toISOString();
  return [
    `# SITREP: ${inc.title}`,
    `- **Incident ID:** \`${inc.id}\``,
    `- **Rule:** \`${inc.rule}\``,
    `- **Severity / Confidence:** ${inc.severity.toUpperCase()} (${inc.confidence}/100)`,
    `- **Coordinates:** ${inc.lat.toFixed(4)}, ${inc.lng.toFixed(4)}${inc.country ? ` (${inc.country})` : ''}`,
    `- **Domains:** ${inc.domains.join(' + ')}`,
    `- **Detected (UTC):** ${ts}`,
    ``,
    `## Assessment`,
    inc.summary,
    ``,
    `## Evidence`,
    ...inc.evidence.map((e) => `- **${e.source}:** ${e.label}`),
    ``,
    `## Analytical Caveat`,
    `> ${inc.caveat}`,
  ].join('\n');
}

export function incidentToStixBundle(inc: FusionIncident): Record<string, unknown> {
  const ts = new Date(inc.detectedAt).toISOString();
  const safeId = inc.id.replace(/[^a-zA-Z0-9-]/g, '-');
  const incId = `incident--00000000-0000-4000-8000-${safeId.slice(0, 12).padEnd(12, '0')}`;
  const noteId = `note--00000000-0000-4000-8000-${safeId.slice(0, 12).padEnd(12, '0')}`;
  return {
    type: 'bundle',
    id: `bundle--00000000-0000-4000-8000-${safeId.slice(0, 12).padEnd(12, '0')}`,
    objects: [
      {
        type: 'incident',
        spec_version: '2.1',
        id: incId,
        created: ts,
        modified: ts,
        name: inc.title,
        description: inc.summary,
        confidence: inc.confidence,
        labels: inc.domains,
      },
      {
        type: 'note',
        spec_version: '2.1',
        id: noteId,
        created: ts,
        modified: ts,
        abstract: `Caveat & provenance for ${inc.id}`,
        content: `${inc.caveat}\nEvidence: ${inc.evidence.map((e) => `${e.source}: ${e.label}`).join('; ')}`,
        object_refs: [incId],
      },
    ],
  };
}
