import { detectMaritimeAnomalies, type ShipKinematicInput } from '@/lib/spatial/spatialCore';
import { correlateFusion, type FusionIncident, type FusionInput } from '@/lib/fusion/fusionEngine';
import type { LiveEntity, LiveLine } from '@/live/types';

export interface SpatialWorkerRequest {
  id: number;
  kind: 'maritime' | 'fusion';
  ships?: ShipKinematicInput[];
  cables?: LiveLine[];
  fusionInput?: FusionInput;
}

export interface SpatialWorkerResponse {
  id: number;
  anomalies?: LiveEntity[];
  incidents?: FusionIncident[];
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (ev: MessageEvent<SpatialWorkerRequest>) => {
    const req = ev.data;
    if (req.kind === 'maritime') {
      const anomalies = detectMaritimeAnomalies(req.ships ?? [], req.cables ?? []);
      self.postMessage({ id: req.id, anomalies } satisfies SpatialWorkerResponse);
    } else if (req.kind === 'fusion' && req.fusionInput) {
      const incidents = correlateFusion(req.fusionInput);
      self.postMessage({ id: req.id, incidents } satisfies SpatialWorkerResponse);
    }
  };
}
