import { Crosshair, Map, Unlock } from 'lucide-react';
import { useGlobeStore } from '@/state/globeStore';
import { useLiveStore } from '@/live/liveStore';
import { livePosition } from './LiveLayers';

export function TargetLockHud() {
  const locked = useGlobeStore((s) => s.lockedTarget);
  const feedData = useLiveStore((s) => (locked ? s.feeds[locked.feed]?.data : undefined));
  if (!locked) return null;
  const entity = feedData?.entities.find((e) => e.id === locked.id);
  const pos = entity ? livePosition(entity, Date.now()) : null;

  return (
    <div className="pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-sm border border-[#E05252]/70 bg-panel/95 px-3 py-1.5 text-xs shadow-lg">
      <Crosshair size={13} className="animate-pulse text-[#E05252]" />
      <span className="font-medium text-ink">LOCK: {locked.label}</span>
      {pos && (
        <span className="mono hidden text-2xs text-ink-3 sm:inline">
          {pos.lat.toFixed(2)}°, {pos.lng.toFixed(2)}°
        </span>
      )}
      {pos && (
        <button
          type="button"
          onClick={() => useGlobeStore.getState().openTactical(pos.lng, pos.lat, 10)}
          className="inline-flex items-center gap-1 rounded-xs border border-line px-1.5 py-0.5 text-2xs text-ink-2 hover:text-ink"
        >
          <Map size={11} /> Tactical
        </button>
      )}
      <button
        type="button"
        onClick={() => useGlobeStore.getState().setLockedTarget(null)}
        className="inline-flex items-center gap-1 rounded-xs border border-line px-1.5 py-0.5 text-2xs text-ink-2 hover:text-ink"
        title="Release target lock"
      >
        <Unlock size={11} /> Unlock
      </button>
    </div>
  );
}
