/**
 * High-frequency globe interaction state. Kept separate from the dashboard store so
 * hover/camera changes never re-render panels. Pointer position is a mutable object
 * read inside animation frames (no React state at all).
 */
import { create } from 'zustand';

export type CameraCommand =
  | { type: 'flyTo'; lng: number; lat: number; distance?: number; nonce: number }
  | { type: 'reset'; nonce: number }
  | { type: 'zoom'; factor: number; nonce: number };

export interface LockedTarget {
  feed: string;
  id: string;
  label: string;
}

export interface TacticalCenter {
  lng: number;
  lat: number;
  zoom: number;
}

interface GlobeState {
  hoveredCountry: string | null;
  hoveredConnection: string | null;
  command: CameraCommand | null;
  cameraDistance: number;
  /** Personal home (lng, lat) used for the start view and "reset view". */
  home: { lng: number; lat: number } | null;
  lockedTarget: LockedTarget | null;
  tacticalOpen: boolean;
  tacticalCenter: TacticalCenter | null;
  setHome: (h: { lng: number; lat: number } | null) => void;
  setHoveredCountry: (id: string | null) => void;
  setHoveredConnection: (id: string | null) => void;
  flyTo: (lng: number, lat: number, distance?: number) => void;
  resetCamera: () => void;
  zoom: (factor: number) => void;
  setCameraDistance: (d: number) => void;
  setLockedTarget: (t: LockedTarget | null) => void;
  openTactical: (lng: number, lat: number, zoom?: number) => void;
  closeTactical: () => void;
  setTacticalZoom: (zoom: number) => void;
}

let nonce = 0;

export const useGlobeStore = create<GlobeState>((set, get) => ({
  hoveredCountry: null,
  hoveredConnection: null,
  command: null,
  cameraDistance: 3,
  home: null,
  lockedTarget: null,
  tacticalOpen: false,
  tacticalCenter: null,
  setHome: (home) => set({ home }),
  setHoveredCountry: (id) => {
    if (get().hoveredCountry !== id) set({ hoveredCountry: id });
  },
  setHoveredConnection: (id) => {
    if (get().hoveredConnection !== id) set({ hoveredConnection: id });
  },
  flyTo: (lng, lat, distance) => set({ command: { type: 'flyTo', lng, lat, distance, nonce: ++nonce } }),
  resetCamera: () => set({ command: { type: 'reset', nonce: ++nonce } }),
  zoom: (factor) => set({ command: { type: 'zoom', factor, nonce: ++nonce } }),
  setCameraDistance: (d) => {
    // Only publish coarse changes (label LOD thresholds), not every frame.
    if (Math.abs(get().cameraDistance - d) > 0.05) set({ cameraDistance: d });
  },
  setLockedTarget: (lockedTarget) => set({ lockedTarget }),
  openTactical: (lng, lat, zoom = 9) => set({ tacticalOpen: true, tacticalCenter: { lng, lat, zoom } }),
  closeTactical: () => set({ tacticalOpen: false }),
  setTacticalZoom: (zoom) => {
    const cur = get().tacticalCenter;
    if (cur) set({ tacticalCenter: { ...cur, zoom: Math.max(5, Math.min(15, zoom)) } });
  },
}));

/** Client-space pointer position, mutated by pointer handlers and read in rAF loops. */
export const pointer = { x: 0, y: 0 };
