/**
 * Sub-15s live telemetry relay client.
 * Uses `VITE_LIVE_RELAY_URL` (Cloudflare Durable Object WebSocket) when configured, or
 * polls FastAPI `/api/live/frame` every 20s when the local backend is reachable.
 */
import { useEffect } from 'react';
import { useDataStore } from '@/state/dataStore';
import { useLiveStore } from '@/live/liveStore';
import { parseEwRows, parseIodaRows, parseSpecialAirRows, type EwRow, type IodaRow, type SpecialAirRow } from '@/live/feeds/osintFeeds';

interface RelayFramePayload {
  time: number;
  ew_jamming?: EwRow[];
  special_air?: SpecialAirRow[];
  ioda_outages?: IodaRow[];
}

function applyRelayFrame(frame: RelayFramePayload) {
  const geo = useDataStore.getState().geo;
  const setFeed = useLiveStore.getState().setFeed;
  const now = Date.now();
  if (frame.ew_jamming?.length) {
    setFeed('ew-jamming', {
      status: 'ok',
      updatedAt: now,
      error: null,
      data: { entities: parseEwRows(frame.ew_jamming, frame.time), sourceTime: frame.time * 1000 },
    });
  }
  if (frame.special_air?.length) {
    setFeed('air-special', {
      status: 'ok',
      updatedAt: now,
      error: null,
      data: { entities: parseSpecialAirRows(frame.special_air, frame.time), sourceTime: frame.time * 1000 },
    });
  }
  if (geo && frame.ioda_outages?.length) {
    setFeed('ioda-outages', {
      status: 'ok',
      updatedAt: now,
      error: null,
      data: { entities: parseIodaRows(frame.ioda_outages, geo), sourceTime: frame.time * 1000 },
    });
  }
}

export function useLiveRelay() {
  const backend = useDataStore((s) => s.backendAvailable);
  const relayUrl = import.meta.env.VITE_LIVE_RELAY_URL as string | undefined;

  useEffect(() => {
    if (relayUrl) {
      let ws: WebSocket | null = null;
      let closed = false;
      const connect = () => {
        if (closed) return;
        ws = new WebSocket(relayUrl);
        ws.onmessage = (ev) => {
          try {
            applyRelayFrame(JSON.parse(String(ev.data)) as RelayFramePayload);
          } catch {
            /* ignore malformed frame */
          }
        };
        ws.onclose = () => {
          if (!closed) setTimeout(connect, 10_000);
        };
      };
      connect();
      return () => {
        closed = true;
        ws?.close();
      };
    }

    if (!backend) return;
    let active = true;
    const pull = async () => {
      try {
        const res = await fetch('/api/live/frame', { cache: 'no-store' });
        if (res.ok && active) applyRelayFrame((await res.json()) as RelayFramePayload);
      } catch {
        /* fallback to scheduled static files */
      }
    };
    void pull();
    const timer = setInterval(() => void pull(), 20_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [backend, relayUrl]);
}
