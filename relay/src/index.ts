/// <reference types="@cloudflare/workers-types" />

export interface Env {
  LIVE_RELAY: DurableObjectNamespace;
}

interface RelayFrame {
  time: number;
  ew_jamming: unknown[][];
  special_air: unknown[][];
  ioda_outages: unknown[][];
}

function hexBin(lng: number, lat: number, cellDeg = 2.0): [number, number] {
  const r = Math.round(lat / cellDeg);
  const xOff = ((r % 2) + 2) % 2 === 1 ? 0.5 * cellDeg : 0;
  const q = Math.round((lng - xOff) / cellDeg);
  return [q, r];
}

function hexCenter(q: number, r: number, cellDeg = 2.0): [number, number] {
  const xOff = ((r % 2) + 2) % 2 === 1 ? 0.5 * cellDeg : 0;
  return [Math.max(-180, Math.min(180, q * cellDeg + xOff)), Math.max(-89.9, Math.min(89.9, r * cellDeg))];
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export class LiveRelayDO implements DurableObject {
  private state: DurableObjectState;
  private latest: RelayFrame = { time: 0, ew_jamming: [], special_air: [], ioda_outages: [] };

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
    const url = new URL(request.url);

    if (url.pathname === '/ws' && request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.state.acceptWebSocket(server);
      await this.ensureAlarm();
      if (this.latest.time > 0) server.send(JSON.stringify(this.latest));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (Date.now() - this.latest.time * 1000 > 15_000) {
      await this.refreshFrame();
    }
    return Response.json(this.latest, { headers: corsHeaders() });
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    try {
      const parsed = JSON.parse(String(msg)) as { bbox?: [number, number, number, number] };
      ws.serializeAttachment(parsed.bbox ?? null);
    } catch {
      /* ignore invalid client filter */
    }
  }

  async alarm(): Promise<void> {
    await this.refreshFrame();
    const sockets = this.state.getWebSockets();
    const payload = JSON.stringify(this.latest);
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        ws.close(1011, 'send failed');
      }
    }
    if (sockets.length > 0) await this.ensureAlarm();
  }

  private async ensureAlarm(): Promise<void> {
    const existing = await this.state.storage.getAlarm();
    if (!existing) await this.state.storage.setAlarm(Date.now() + 15_000);
  }

  private async refreshFrame(): Promise<void> {
    const nowSec = Math.floor(Date.now() / 1000);
    const seen = new Map<string, Record<string, unknown>>();
    const urls = [
      'https://api.adsb.lol/v2/mil',
      'https://api.adsb.lol/v2/lat/57/lon/20/dist/250',
      'https://api.adsb.lol/v2/lat/44/lon/34/dist/250',
      'https://api.adsb.lol/v2/lat/26/lon/56/dist/250',
    ];
    await Promise.allSettled(
      urls.map(async (u) => {
        const res = await fetch(u, { headers: { 'User-Agent': 'RusterBallRelay/0.1' } });
        if (!res.ok) return;
        const data = (await res.json()) as { ac?: Array<Record<string, unknown>> };
        for (const a of data.ac ?? []) {
          if (a.hex && a.lat != null && a.lon != null && a.alt_baro !== 'ground') seen.set(String(a.hex), a);
        }
      }),
    );

    const bins = new Map<string, { q: number; r: number; deg: number; tot: number; minNic: number }>();
    for (const a of seen.values()) {
      const nic = typeof a.nic === 'number' ? a.nic : null;
      const nac = typeof a.nac_p === 'number' ? a.nac_p : null;
      if (nic == null && nac == null) continue;
      const [q, r] = hexBin(Number(a.lon), Number(a.lat), 2.0);
      const key = `${q}:${r}`;
      const acc = bins.get(key) ?? { q, r, deg: 0, tot: 0, minNic: 11 };
      acc.tot += 1;
      if ((nic != null && nic < 5) || (nac != null && nac < 6)) acc.deg += 1;
      if (nic != null) acc.minNic = Math.min(acc.minNic, nic);
      bins.set(key, acc);
    }

    const ew: unknown[][] = [];
    for (const [id, b] of bins) {
      if (b.tot >= 2 && b.deg / b.tot >= 0.35) {
        const [lng, lat] = hexCenter(b.q, b.r, 2.0);
        ew.push([id, Math.round(lng * 1000) / 1000, Math.round(lat * 1000) / 1000, b.deg, b.tot, b.minNic, Math.round((b.deg * 100) / b.tot)]);
      }
    }

    const special: unknown[][] = [];
    try {
      const r = await fetch('https://api.adsb.lol/v2/sqk/7700');
      if (r.ok) {
        const d = (await r.json()) as { ac?: Array<Record<string, unknown>> };
        for (const a of d.ac ?? []) {
          if (a.hex && a.lat != null && a.lon != null && a.alt_baro !== 'ground') {
            const altM = typeof a.alt_baro === 'number' ? Math.round(a.alt_baro * 0.3048) : null;
            const gsMs = typeof a.gs === 'number' ? Math.round((a.gs / 1.94384) * 10) / 10 : null;
            special.push([a.hex, String(a.flight ?? a.r ?? a.hex).trim(), a.lon, a.lat, altM, gsMs, a.track ?? null, '7700', a.t ?? '', 'EMERGENCY_7700']);
          }
        }
      }
    } catch {
      /* tolerate upstream blip */
    }

    this.latest = { time: nowSec, ew_jamming: ew, special_air: special, ioda_outages: [] };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const id = env.LIVE_RELAY.idFromName('global');
    return env.LIVE_RELAY.get(id).fetch(request);
  },
};
