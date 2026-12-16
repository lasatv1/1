import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Color, DoubleSide, InstancedMesh, Matrix4, MeshBasicMaterial, RingGeometry, Vector3 } from 'three';
import type { Projection } from '@/lib/geo/sphere';
import { useFusionStore } from '@/state/fusionStore';
import { useGlobeStore } from '@/state/globeStore';

const tmpM = new Matrix4();
const v0 = new Vector3();
const vE = new Vector3();
const vN = new Vector3();
const vU = new Vector3();

export function FusionLayer({ proj }: { proj: Projection }) {
  const incidents = useFusionStore((s) => s.incidents);
  const camDist = useGlobeStore((s) => s.cameraDistance);
  const ref = useRef<InstancedMesh>(null);
  const geometry = useMemo(() => new RingGeometry(0.55, 1, 24), []);
  const material = useMemo(
    () => new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, side: DoubleSide, depthWrite: false, toneMapped: false }),
    [],
  );
  const capacity = Math.max(1, incidents.length);

  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh || incidents.length === 0) return;
    const pulse = 1 + 0.28 * Math.sin(clock.elapsedTime * 3.2);
    const scaleBase = 0.015 * Math.max(0.18, Math.min(1.8, (camDist - 1) / 2.2)) * pulse;
    const col = new Color();
    incidents.forEach((inc, i) => {
      v0.set(...proj.point(inc.lng, inc.lat, 0.005));
      vE.set(...proj.point(inc.lng + 0.01, inc.lat, 0.005)).sub(v0).normalize();
      vN.set(...proj.point(inc.lng, Math.min(89.99, inc.lat + 0.01), 0.005)).sub(v0).normalize();
      vU.crossVectors(vE, vN).normalize();
      tmpM.makeBasis(vE.clone().multiplyScalar(scaleBase), vN.clone().multiplyScalar(scaleBase), vU.clone().multiplyScalar(scaleBase)).setPosition(v0);
      mesh.setMatrixAt(i, tmpM);
      mesh.setColorAt(i, col.set(inc.severity === 'critical' ? '#FF4D4F' : '#E07A38'));
    });
    mesh.count = incidents.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  if (incidents.length === 0) return null;

  return (
    <instancedMesh
      key={capacity}
      ref={ref}
      args={[geometry, material, capacity]}
      renderOrder={11}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 5 || e.instanceId == null) return;
        e.stopPropagation();
        const inc = incidents[e.instanceId];
        if (!inc) return;
        useFusionStore.getState().setSelectedId(inc.id);
        useGlobeStore.getState().flyTo(inc.lng, inc.lat, 2.2);
      }}
    />
  );
}
