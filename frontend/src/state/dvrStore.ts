/**
 * 4D Time-Machine DVR store: records periodic snapshots of live non-satellite telemetry
 * and lets analysts scrub or replay past minutes across all globe layers.
 */
import { create } from 'zustand';
import type { LiveEntity } from '@/live/types';

export interface DvrSnapshot {
  t: number;
  feeds: Record<string, LiveEntity[]>;
}

const MAX_FRAMES = 180; // 3 hours at 1-minute cadence

interface DvrState {
  snapshots: DvrSnapshot[];
  /** Null when live; epoch ms when scrubbing or replaying history. */
  playhead: number | null;
  playing: boolean;
  speed: 1 | 10 | 60 | 300;
  recordFrame: (t: number, feeds: Record<string, LiveEntity[]>) => void;
  setPlayhead: (t: number | null) => void;
  togglePlay: () => void;
  setSpeed: (s: DvrState['speed']) => void;
  stepMinutes: (deltaMin: number) => void;
  goLive: () => void;
}

export const useDvrStore = create<DvrState>((set, get) => ({
  snapshots: [],
  playhead: null,
  playing: false,
  speed: 60,
  recordFrame: (t, feeds) => {
    const snaps = get().snapshots;
    const last = snaps[snaps.length - 1];
    if (last && t - last.t < 55_000) return;
    const next = [...snaps, { t, feeds }].slice(-MAX_FRAMES);
    set({ snapshots: next });
  },
  setPlayhead: (playhead) => set({ playhead, playing: playhead == null ? false : get().playing }),
  togglePlay: () => {
    const st = get();
    if (st.playhead == null) {
      const first = st.snapshots[0]?.t ?? Date.now() - 30 * 60_000;
      set({ playhead: first, playing: true });
    } else {
      set({ playing: !st.playing });
    }
  },
  setSpeed: (speed) => set({ speed }),
  stepMinutes: (deltaMin) => {
    const st = get();
    const base = st.playhead ?? Date.now();
    const target = Math.min(Date.now(), base + deltaMin * 60_000);
    set({ playhead: target >= Date.now() - 5_000 ? null : target, playing: false });
  },
  goLive: () => set({ playhead: null, playing: false }),
}));
