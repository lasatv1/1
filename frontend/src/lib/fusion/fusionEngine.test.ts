import { describe, expect, it } from 'vitest';
import { correlateFusion, incidentToMarkdownSitrep, incidentToStixBundle } from './fusionEngine';

describe('fusionEngine', () => {
  it('correlates F1-F4 cross-domain incidents and exports Sitrep and STIX 2.1', () => {
    const now = Date.parse('2026-12-16T12:00:00Z');
    const incidents = correlateFusion({
      now,
      aisAnomalies: [{ id: 'cable:123', lng: 20.0, lat: 56.0, label: 'Cable Loiter: MV TEST', sub: '0.5 kn', props: [] }],
      quakes: [],
      cables: [{ id: 'c1', label: 'C1', coords: [[[19.9, 56.0], [20.1, 56.0]]], props: [] }],
      ewJamming: [{ id: '10:28', lng: 20.0, lat: 56.0, label: 'GNSS (80%)', sub: '4/5 degraded', props: [] }],
      airMilitary: [{ id: 'ae1', lng: 20.5, lat: 56.2, label: 'FORTE10', sub: 'RQ4', props: [] }],
      airSpecial: [],
      conflict: [{ id: '37.8,48.0', lng: 37.8, lat: 48.0, label: 'Frontline', props: [] }],
      thermal: [{ id: 't1', lng: 37.85, lat: 48.02, label: 'Thermal (42 MW)', props: [['Max FRP', '42 MW']] }],
      iodaOutages: [{ id: 'ioda:LV', lng: 24.1, lat: 56.9, label: 'Internet Disruption: Latvia', sub: 'CRITICAL', props: [['Country', 'LV']] }],
      dshield: [{ id: '1.2.3.4', lng: 24.1, lat: 56.9, label: '1.2.3.4', props: [['Country', 'LV']] }],
      ctiEvents: [],
    });

    const rules = new Set(incidents.map((i) => i.rule));
    expect(rules.has('cable_threat')).toBe(true);
    expect(rules.has('ew_airspace')).toBe(true);
    expect(rules.has('kinetic_thermal')).toBe(true);
    expect(rules.has('cyber_blackout')).toBe(true);

    const first = incidents[0]!;
    expect(incidentToMarkdownSitrep(first)).toContain('# SITREP:');
    const stix = incidentToStixBundle(first) as { type: string; objects: Array<{ type: string }> };
    expect(stix.type).toBe('bundle');
    expect(stix.objects.some((o) => o.type === 'incident')).toBe(true);
  });
});
