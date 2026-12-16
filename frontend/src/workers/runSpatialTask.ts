import { detectMaritimeAnomalies, type ShipKinematicInput } from '@/lib/spatial/spatialCore';
import { correlateFusion, type FusionIncident, type FusionInput } from '@/lib/fusion/fusionEngine';
import type { LiveEntity, LiveLine } from '@/live/types';
import type { SpatialWorkerRequest, SpatialWorkerResponse } from './spatialWorker';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (res: SpatialWorkerResponse) => void>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./spatialWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<SpatialWorkerResponse>) => {
        const cb = pending.get(ev.data.id);
        if (cb) {
          pending.delete(ev.data.id);
          cb(ev.data);
        }
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
      };
    } catch {
      return null;
    }
  }
  return worker;
}

export async function runMaritimeAnomalies(ships: ShipKinematicInput[], cables: LiveLine[]): Promise<LiveEntity[]> {
  const w = getWorker();
  if (!w) return detectMaritimeAnomalies(ships, cables);
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, (res) => resolve(res.anomalies ?? []));
    const req: SpatialWorkerRequest = { id, kind: 'maritime', ships, cables };
    w.postMessage(req);
  });
}

export async function runFusionCorrelation(fusionInput: FusionInput): Promise<FusionIncident[]> {
  const w = getWorker();
  if (!w) return correlateFusion(fusionInput);
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, (res) => resolve(res.incidents ?? []));
    const req: SpatialWorkerRequest = { id, kind: 'fusion', fusionInput };
    w.postMessage(req);
  });
}
