import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry } from 'three';
import type { Projection } from '@/lib/geo/sphere';
import { useProfileStore } from '@/state/profileStore';

export function WatchboxLayer({ proj }: { proj: Projection }) {
  const watchboxes = useProfileStore((s) => s.watchboxes);
  const enabled = useMemo(() => watchboxes.filter((w) => w.enabled), [watchboxes]);

  const geometry = useMemo(() => {
    if (enabled.length === 0) return null;
    const flat: number[] = [];
    for (const wb of enabled) {
      const [minLng, minLat, maxLng, maxLat] = wb.bbox;
      const steps = 12;
      const ring: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) ring.push([minLng + ((maxLng - minLng) * i) / steps, minLat]);
      for (let i = 1; i <= steps; i++) ring.push([maxLng, minLat + ((maxLat - minLat) * i) / steps]);
      for (let i = 1; i <= steps; i++) ring.push([maxLng - ((maxLng - minLng) * i) / steps, maxLat]);
      for (let i = 1; i <= steps; i++) ring.push([minLng, maxLat - ((maxLat - minLat) * i) / steps]);
      for (let i = 0; i + 1 < ring.length; i++) {
        const a = proj.point(ring[i]![0], ring[i]![1], 0.004);
        const b = proj.point(ring[i + 1]![0], ring[i + 1]![1], 0.004);
        flat.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(flat), 3));
    return g;
  }, [enabled, proj]);

  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;

  return (
    <lineSegments geometry={geometry} renderOrder={7} ref={(o) => o?.computeLineDistances()}>
      <lineDashedMaterial color="#4FA3A5" dashSize={0.014} gapSize={0.008} transparent opacity={0.85} depthWrite={false} />
    </lineSegments>
  );
}
