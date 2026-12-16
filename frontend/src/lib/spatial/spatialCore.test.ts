import { describe, expect, it } from 'vitest';
import { aggregateEwJammingCells, detectMaritimeAnomalies, haversineKm, hexBin, pointToSegmentKm } from './spatialCore';
import type { LiveLine } from '@/live/types';

describe('spatialCore', () => {
  it('computes accurate great-circle and segment distances', () => {
    const londonParis = haversineKm(-0.1276, 51.5072, 2.3522, 48.8566);
    expect(londonParis).toBeGreaterThan(340);
    expect(londonParis).toBeLessThan(347);
    const segDist = pointToSegmentKm(20.0, 56.01, 19.9, 56.0, 20.1, 56.0);
    expect(segDist).toBeLessThan(1.5);
  });

  it('bins EW NIC/NACp samples and flags degraded hexes', () => {
    const [q, r] = hexBin(20.0, 56.0, 2.0);
    expect(typeof q).toBe('number');
    expect(typeof r).toBe('number');
    const cells = aggregateEwJammingCells([
      { lng: 20.0, lat: 56.0, nic: 2, nacP: 3 },
      { lng: 20.1, lat: 56.1, nic: 3, nacP: 4 },
      { lng: 20.2, lat: 56.0, nic: 8, nacP: 9 },
      { lng: 10.0, lat: 50.0, nic: 9, nacP: 9 },
      { lng: 10.1, lat: 50.0, nic: 9, nacP: 9 },
    ]);
    expect(cells).toHaveLength(1);
    expect(cells[0]?.pct).toBe(67);
    expect(cells[0]?.minNic).toBe(2);
  });

  it('detects AIS spoofing jumps, subsea cable loitering, and dark STS transfers', () => {
    const cables: LiveLine[] = [
      { id: 'c1', label: 'Baltic Cable', coords: [[[19.9, 56.0], [20.1, 56.0]]], props: [] },
    ];
    const anomalies = detectMaritimeAnomalies(
      [
        {
          id: '111000111',
          label: 'TANKER A',
          lng: 20.0,
          lat: 56.0,
          speedKts: 0.6,
          shipType: 80,
          prev: { lng: 19.0, lat: 56.0, dtSec: 60 },
        },
        {
          id: '222000222',
          label: 'TANKER B',
          lng: 20.001,
          lat: 56.001,
          speedKts: 0.4,
          shipType: 81,
        },
      ],
      cables,
    );
    expect(anomalies.some((a) => a.id === 'spoof:111000111')).toBe(true);
    expect(anomalies.some((a) => a.id === 'cable:111000111')).toBe(true);
    expect(anomalies.some((a) => a.id.startsWith('sts:'))).toBe(true);
  });
});
