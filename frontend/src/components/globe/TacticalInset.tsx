import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Minus, Plus, Satellite, X } from 'lucide-react';
import { useGlobeStore } from '@/state/globeStore';
import { useLiveStore } from '@/live/liveStore';
import { useDvrStore } from '@/state/dvrStore';
import { useProfileStore } from '@/state/profileStore';
import { livePosition } from './LiveLayers';

function lngToTileX(lng: number, z: number) {
  return ((lng + 180) / 360) * 2 ** z;
}
function latToTileY(lat: number, z: number) {
  const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z;
}

/**
 * Lightweight zero-dependency Web Mercator tactical recon inset.
 * Renders Dark Tactical or ESRI World Imagery tiles with live entity vectors, cables, and watchboxes.
 */
export function TacticalInset() {
  const open = useGlobeStore((s) => s.tacticalOpen);
  const center = useGlobeStore((s) => s.tacticalCenter);
  const setZoom = useGlobeStore((s) => s.setTacticalZoom);
  const close = useGlobeStore((s) => s.closeTactical);
  const feeds = useLiveStore((s) => s.feeds);
  const enabled = useLiveStore((s) => s.enabled);
  const playhead = useDvrStore((s) => s.playhead);
  const watchboxes = useProfileStore((s) => s.watchboxes);

  const [satMode, setSatMode] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const width = expanded ? 520 : 320;
  const height = expanded ? 360 : 220;

  useEffect(() => {
    if (!open || !center) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const z = center.zoom;
    const cx = lngToTileX(center.lng, z);
    const cy = latToTileY(center.lat, z);
    const tileSize = 256;
    const minTx = Math.floor(cx - width / (2 * tileSize));
    const maxTx = Math.floor(cx + width / (2 * tileSize));
    const minTy = Math.floor(cy - height / (2 * tileSize));
    const maxTy = Math.floor(cy + height / (2 * tileSize));
    const maxTiles = 2 ** z;

    const project = (lng: number, lat: number): [number, number] => [
      width / 2 + (lngToTileX(lng, z) - cx) * tileSize,
      height / 2 + (latToTileY(lat, z) - cy) * tileSize,
    ];

    const drawOverlay = () => {
      // Submarine cables
      const cables = feeds.cables?.data?.lines ?? [];
      ctx.strokeStyle = 'rgba(111, 138, 163, 0.7)';
      ctx.lineWidth = 1.2;
      for (const c of cables) {
        for (const poly of c.coords) {
          ctx.beginPath();
          poly.forEach(([lng, lat], idx) => {
            const [px, py] = project(lng, lat);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.stroke();
        }
      }

      // Watchboxes
      ctx.strokeStyle = 'rgba(79, 163, 165, 0.85)';
      ctx.setLineDash([4, 3]);
      for (const wb of watchboxes.filter((w) => w.enabled)) {
        const [x0, y0] = project(wb.bbox[0], wb.bbox[3]);
        const [x1, y1] = project(wb.bbox[2], wb.bbox[1]);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
      ctx.setLineDash([]);

      // Live entities
      const now = playhead ?? Date.now();
      for (const fid of enabled) {
        const ents = feeds[fid]?.data?.entities ?? [];
        for (const e of ents) {
          const pos = livePosition(e, now);
          if (!pos) continue;
          const [px, py] = project(pos.lng, pos.lat);
          if (px < -10 || py < -10 || px > width + 10 || py > height + 10) continue;
          ctx.fillStyle = e.color ?? '#E07A38';
          ctx.beginPath();
          ctx.arc(px, py, 3.2, 0, Math.PI * 2);
          ctx.fill();
          if (e.heading != null) {
            const rad = (e.heading * Math.PI) / 180;
            ctx.strokeStyle = e.color ?? '#E07A38';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + Math.sin(rad) * 10, py - Math.cos(rad) * 10);
            ctx.stroke();
          }
        }
      }

      // Center reticle
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(width / 2 - 8, height / 2);
      ctx.lineTo(width / 2 + 8, height / 2);
      ctx.moveTo(width / 2, height / 2 - 8);
      ctx.lineTo(width / 2, height / 2 + 8);
      ctx.stroke();
    };

    ctx.fillStyle = '#0b0d10';
    ctx.fillRect(0, 0, width, height);
    drawOverlay();

    let cancelled = false;
    const loadedTiles: Array<{ img: HTMLImageElement; dx: number; dy: number }> = [];
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        if (ty < 0 || ty >= maxTiles) continue;
        const wrappedX = ((tx % maxTiles) + maxTiles) % maxTiles;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = satMode
          ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${wrappedX}`
          : `https://basemaps.cartocdn.com/dark_all/${z}/${wrappedX}/${ty}.png`;
        img.onload = () => {
          if (cancelled) return;
          const dx = width / 2 + (tx - cx) * tileSize;
          const dy = height / 2 + (ty - cy) * tileSize;
          loadedTiles.push({ img, dx, dy });
          ctx.fillStyle = '#0b0d10';
          ctx.fillRect(0, 0, width, height);
          for (const t of loadedTiles) ctx.drawImage(t.img, t.dx, t.dy, tileSize, tileSize);
          drawOverlay();
        };
      }
    }
    return () => {
      cancelled = true;
    };
  }, [open, center, satMode, width, height, feeds, enabled, playhead, watchboxes]);

  if (!open || !center) return null;

  const metersPerPx = (156543.03 * Math.cos((center.lat * Math.PI) / 180)) / 2 ** center.zoom;
  const scaleKm = ((metersPerPx * 60) / 1000).toFixed(1);

  return (
    <div className="pointer-events-auto absolute bottom-3 right-3 z-20 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-sm border border-line-strong bg-panel shadow-xl">
      <div className="flex h-7 items-center gap-1.5 border-b border-line bg-bg-2 px-2 text-2xs">
        <span className="font-semibold text-ink">Tactical Recon</span>
        <span className="mono text-ink-3">
          {center.lat.toFixed(2)}°, {center.lng.toFixed(2)}° · z{center.zoom}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setSatMode(!satMode)}
          className={`inline-flex items-center gap-1 rounded-xs border px-1.5 py-0.5 ${satMode ? 'border-accent text-accent' : 'border-line text-ink-3 hover:text-ink'}`}
          title="Toggle optical satellite imagery"
        >
          <Satellite size={10} /> {satMode ? 'Sat' : 'Dark'}
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => setZoom(center.zoom - 1)} className="p-0.5 text-ink-3 hover:text-ink">
          <Minus size={11} />
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => setZoom(center.zoom + 1)} className="p-0.5 text-ink-3 hover:text-ink">
          <Plus size={11} />
        </button>
        <button type="button" aria-label="Resize inset" onClick={() => setExpanded(!expanded)} className="hidden p-0.5 text-ink-3 hover:text-ink sm:inline-flex">
          {expanded ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
        </button>
        <button type="button" aria-label="Close tactical inset" onClick={close} className="p-0.5 text-ink-3 hover:text-ink">
          <X size={12} />
        </button>
      </div>
      <div className="relative">
        <canvas ref={canvasRef} width={width} height={height} className="block max-w-full" />
        <div className="pointer-events-none absolute bottom-1.5 left-2 rounded-xs bg-black/70 px-1.5 py-0.5 text-[10px] text-ink-2">
          <span className="inline-block w-[60px] border-b border-ink-2" /> {scaleKm} km
        </div>
      </div>
    </div>
  );
}
