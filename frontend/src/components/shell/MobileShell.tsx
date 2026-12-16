import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BarChart3, FolderSearch, Info, Layers, Search, SlidersHorizontal, X } from 'lucide-react';
import { useAppStore, type Overlay } from '@/state/appStore';
import { useDataStore } from '@/state/dataStore';
import { useFusionStore } from '@/state/fusionStore';
import { isStale } from '@/lib/freshness';
import { LeftPanel } from '@/components/panels/LeftPanel';
import { RightPanel } from '@/components/panels/RightPanel';
import { cx } from '@/components/common/ui';

type Sheet = 'none' | 'layers' | 'menu';

/**
 * Bottom sheet over the map. It never covers more than ~70% of the screen, so the map stays
 * visible and the user keeps context. Drag the handle down (or tap the backdrop) to close.
 */
function BottomSheet({ title, onClose, children, tall }: { title: string; onClose: () => void; children: ReactNode; tall?: boolean }) {
  const startY = useRef<number | null>(null);
  const [dy, setDy] = useState(0);
  return (
    <>
      <div className="absolute inset-0 z-30 bg-black/30" onClick={onClose} aria-hidden />
      <section
        role="dialog"
        aria-label={title}
        className={cx(
          'absolute inset-x-0 bottom-0 z-40 flex flex-col overflow-hidden rounded-t-xl border-t border-line bg-panel shadow-[0_-8px_24px_rgba(0,0,0,0.35)]',
          tall ? 'h-[72dvh]' : 'max-h-[60dvh]',
        )}
        style={{ transform: `translateY(${dy}px)`, paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div
          className="flex shrink-0 touch-none items-center gap-2 px-3 pb-1 pt-2"
          onPointerDown={(e) => ((startY.current = e.clientY), e.currentTarget.setPointerCapture(e.pointerId))}
          onPointerMove={(e) => startY.current != null && setDy(Math.max(0, e.clientY - startY.current))}
          onPointerUp={() => {
            if (dy > 80) onClose();
            startY.current = null;
            setDy(0);
          }}
        >
          <div className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-line-strong" aria-hidden />
          <span className="mt-2 flex-1 text-sm font-medium text-ink">{title}</span>
          <button type="button" aria-label="Close" className="mt-2 flex h-9 w-9 items-center justify-center rounded text-ink-2" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </section>
    </>
  );
}

function NavButton({ label, icon, active, onClick }: { label: string; icon: ReactNode; active?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx('flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px]', active ? 'text-ink' : 'text-ink-3')}
    >
      {icon}
      {label}
    </button>
  );
}

const MENU: Array<{ id: Overlay; label: string; icon: ReactNode }> = [
  { id: 'investigations', label: 'Investigations', icon: <FolderSearch size={18} /> },
  { id: 'analytics', label: 'Analytics', icon: <BarChart3 size={18} /> },
  { id: 'about', label: 'About', icon: <Info size={18} /> },
];

/** Phone layout: the map fills the screen; everything else lives in sheets and a bottom bar. */
export function MobileShell({ map, overlays }: { map: ReactNode; overlays: ReactNode }) {
  const [sheet, setSheet] = useState<Sheet>('none');
  const rightOpen = useAppStore((s) => s.rightOpen);
  const inspect = useAppStore((s) => s.inspect);
  const overlay = useAppStore((s) => s.overlay);
  const mode = useDataStore((s) => s.dataset?.mode);
  const sources = useDataStore((s) => s.dataset?.sources);
  const fusionCount = useFusionStore((s) => s.incidents.length);
  const staleCount = mode === 'live' ? (sources?.filter((s) => isStale(s) || s.status === 'degraded' || s.status === 'unavailable').length ?? 0) : 0;

  // Panels start closed on phones; a tap on a country/arc opens details as a sheet.
  useEffect(() => {
    useAppStore.setState({ compact: true, leftOpen: false, rightOpen: false });
  }, []);
  useEffect(() => {
    if (rightOpen) setSheet('none');
  }, [rightOpen]);

  const detailsOpen = rightOpen && sheet === 'none' && overlay === 'none';
  const closeDetails = () => useAppStore.getState().setRightOpen(false);

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-bg" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-bg-2 px-3">
        <span className="text-[13px] font-semibold text-ink">Ruster Ball</span>
        {mode === 'demo' && <span className="rounded-sm border border-line px-1.5 py-0.5 text-[10px] uppercase text-ink-3">Demo data</span>}
        {fusionCount > 0 && (
          <button
            type="button"
            onClick={() => setSheet('layers')}
            className="rounded-sm border border-[#E07A38]/60 px-1.5 py-0.5 text-[10px] text-[#E07A38]"
          >
            {fusionCount} fusion
          </button>
        )}
        {staleCount > 0 && (
          <span className="rounded-sm border border-[#B5524E]/60 px-1.5 py-0.5 text-[10px] text-[#D9837F]" title={`${staleCount} feed(s) stale or degraded`}>
            {staleCount} stale
          </span>
        )}
        <span className="flex-1" />
        <button type="button" aria-label="Search" className="flex h-9 w-9 items-center justify-center text-ink-2" onClick={() => useAppStore.getState().setSearchOpen(true)}>
          <Search size={18} />
        </button>
      </header>

      <main id="globe-viewport" className="relative min-h-0 flex-1">
        {map}
        {overlays}
        {sheet === 'layers' && (
          <BottomSheet title="Layers & filters" tall onClose={() => setSheet('none')}>
            <LeftPanel />
          </BottomSheet>
        )}
        {sheet === 'menu' && (
          <BottomSheet title="More" onClose={() => setSheet('none')}>
            <ul className="p-2">
              {MENU.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className="flex min-h-[48px] w-full items-center gap-3 rounded px-3 text-left text-sm text-ink hover:bg-bg-2"
                    onClick={() => (useAppStore.getState().setOverlay(m.id), setSheet('none'))}
                  >
                    {m.icon}
                    {m.label}
                  </button>
                </li>
              ))}
            </ul>
          </BottomSheet>
        )}
        {detailsOpen && (
          <BottomSheet title="Details" tall={!!inspect} onClose={closeDetails}>
            <RightPanel />
          </BottomSheet>
        )}
      </main>

      <nav aria-label="Primary" className="flex shrink-0 border-t border-line bg-bg-2" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <NavButton label="Map" icon={<Layers size={18} />} active={sheet === 'none' && !detailsOpen && overlay === 'none'} onClick={() => (setSheet('none'), closeDetails(), useAppStore.getState().setOverlay('none'))} />
        <NavButton label="Layers" icon={<SlidersHorizontal size={18} />} active={sheet === 'layers'} onClick={() => (closeDetails(), setSheet(sheet === 'layers' ? 'none' : 'layers'))} />
        <NavButton label="Details" icon={<Info size={18} />} active={detailsOpen} onClick={() => (setSheet('none'), useAppStore.getState().setRightOpen(!detailsOpen))} />
        <NavButton label="More" icon={<BarChart3 size={18} />} active={sheet === 'menu'} onClick={() => (closeDetails(), setSheet(sheet === 'menu' ? 'none' : 'menu'))} />
      </nav>
    </div>
  );
}
