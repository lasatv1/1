import { create } from 'zustand';
import type { FusionIncident } from '@/lib/fusion/fusionEngine';
import { useLiveStore } from '@/live/liveStore';
import { useDataStore } from '@/state/dataStore';
import { runFusionCorrelation } from '@/workers/runSpatialTask';

interface FusionState {
  incidents: FusionIncident[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
}

export const useFusionStore = create<FusionState>((set) => ({
  incidents: [],
  selectedId: null,
  setSelectedId: (selectedId) => set({ selectedId }),
}));

let started = false;
let timer = 0;

export function startFusionPipeline() {
  if (started) return;
  started = true;
  const recompute = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const live = useLiveStore.getState().feeds;
      const ds = useDataStore.getState().dataset;
      void runFusionCorrelation({
        now: Date.now(),
        aisAnomalies: live['ais-anomalies']?.data?.entities ?? [],
        quakes: live.quakes?.data?.entities ?? [],
        cables: live.cables?.data?.lines ?? [],
        ewJamming: live['ew-jamming']?.data?.entities ?? [],
        airMilitary: live.military?.data?.entities ?? [],
        airSpecial: live['air-special']?.data?.entities ?? [],
        conflict: live.conflict?.data?.entities ?? [],
        thermal: live['firms-thermal']?.data?.entities ?? [],
        iodaOutages: live['ioda-outages']?.data?.entities ?? [],
        dshield: live.dshield?.data?.entities ?? [],
        ctiEvents: ds?.events ?? [],
      }).then((incidents) => useFusionStore.setState({ incidents }));
    }, 500);
  };
  useLiveStore.subscribe(recompute);
  useDataStore.subscribe(recompute);
  recompute();
}
