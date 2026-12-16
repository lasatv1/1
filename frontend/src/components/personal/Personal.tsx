/**
 * Personal layer: greeting, "Your Watch" (what is happening near the places you care
 * about), proximity alerts and the profile dialog. Everything here reads the profile from
 * this browser only (see state/profileStore.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { Bell, MapPin, Plus, ShieldAlert, X } from 'lucide-react';
import { useProfileStore, distanceKm, STRATEGIC_CHOKEPOINTS, type Watchbox } from '@/state/profileStore';
import { useDataStore } from '@/state/dataStore';
import { useDerivedStore } from '@/state/derivedStore';
import { useAppStore } from '@/state/appStore';
import { useGlobeStore } from '@/state/globeStore';
import { useLiveStore } from '@/live/liveStore';
import { LIVE_FEED_BY_ID } from '@/live/feeds';
import { counterEnabled, subscribeCounter } from '@/lib/counter';
import { fmtInt } from '@/lib/format';
import { Button, IconButton, SectionTitle, Toggle, cx } from '@/components/common/ui';

/* ------------------------------------------------------------------ helpers */

function greeting(hour: number) {
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const FEEDS_NEAR: Array<{ id: string; label: (n: number) => string }> = [
  { id: 'conflict', label: (n) => `${n} conflict ${n === 1 ? 'place' : 'places'}` },
  { id: 'quakes', label: (n) => `${n} ${n === 1 ? 'quake' : 'quakes'}` },
  { id: 'eonet', label: (n) => `${n} natural ${n === 1 ? 'event' : 'events'}` },
  { id: 'military', label: (n) => `${n} military aircraft` },
  { id: 'flights', label: (n) => `${n} aircraft` },
  { id: 'ships', label: (n) => `${n} ${n === 1 ? 'ship' : 'ships'}` },
  { id: 'ships-baltic', label: (n) => `${n} Baltic ${n === 1 ? 'ship' : 'ships'}` },
  { id: 'dshield', label: (n) => `${n} top ${n === 1 ? 'attacker' : 'attackers'}` },
  { id: 'ew-jamming', label: (n) => `${n} EW jamming ${n === 1 ? 'zone' : 'zones'}` },
  { id: 'ais-anomalies', label: (n) => `${n} maritime ${n === 1 ? 'anomaly' : 'anomalies'}` },
  { id: 'air-special', label: (n) => `${n} special ${n === 1 ? 'aircraft' : 'aircraft'}` },
  { id: 'ioda-outages', label: (n) => `${n} internet ${n === 1 ? 'outage' : 'outages'}` },
];

/* ------------------------------------------------------------- Your Watch */

export function MyWatch() {
  const geo = useDataStore((s) => s.geo);
  const name = useProfileStore((s) => s.name);
  const home = useProfileStore((s) => s.home);
  const watch = useProfileStore((s) => s.watch);
  const radiusKm = useProfileStore((s) => s.radiusKm);
  const feeds = useLiveStore((s) => s.feeds);
  const enabled = useLiveStore((s) => s.enabled);
  const stats = useDerivedStore((s) => s.stats);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const places = useMemo(() => [...new Set([...(home ? [home] : []), ...watch])], [home, watch]);
  const rows = useMemo(() => {
    if (!geo) return [];
    return places.flatMap((id) => {
      const c = geo.byId.get(id);
      if (!c) return [];
      const near = FEEDS_NEAR.filter((f) => enabled.has(f.id)).flatMap((f) => {
        const ents = feeds[f.id]?.data?.entities ?? [];
        const n = ents.filter((e) => distanceKm(c.anchor, [e.lng, e.lat]) <= radiusKm).length;
        return n ? [{ id: f.id, text: f.label(n), color: LIVE_FEED_BY_ID[f.id]?.color }] : [];
      });
      return [{ id, c, near, intel: stats.get(id)?.total ?? 0 }];
    });
  }, [geo, places, feeds, enabled, radiusKm, stats]);

  const openProfile = () => useAppStore.getState().setOverlay('profile');

  return (
    <section className="rounded-xs border border-line bg-bg-2 px-3 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-ink">
          {greeting(now.getHours())}
          {name ? `, ${name}` : ''}
        </h2>
        <span className="mono text-2xs text-ink-3">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} local
        </span>
      </div>
      <FailedSigninNotice />
      <div className="mt-3 flex items-center justify-between">
        <h3 className="label-caps">Your watch · within {radiusKm.toLocaleString()} km</h3>
        <button type="button" onClick={openProfile} className="text-2xs text-accent hover:underline">
          Edit
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="mt-1.5 text-xs text-ink-3">
          Pick your home and the places you care about to see what is happening near them.{' '}
          <button type="button" className="text-accent hover:underline" onClick={openProfile}>
            Personalize
          </button>
        </p>
      ) : (
        <ul className="mt-1.5 flex flex-col">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-line py-1.5 last:border-0">
              <button
                type="button"
                className="flex w-full items-center gap-1.5 text-left text-sm font-medium text-ink hover:underline"
                onClick={() => {
                  useGlobeStore.getState().flyTo(r.c.anchor[0], r.c.anchor[1], 2.6);
                  useAppStore.getState().selectCountry(r.id);
                }}
              >
                <MapPin size={12} className="shrink-0 text-ink-3" />
                {r.c.name}
                {r.id === home && <span className="text-2xs font-normal text-ink-3">home</span>}
              </button>
              <div className="mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5 pl-[18px] text-2xs text-ink-2">
                {r.near.length === 0 && <span className="text-ink-3">Quiet: nothing in the enabled live layers nearby</span>}
                {r.near.map((n) => (
                  <span key={n.id} className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: n.color }} />
                    {n.text}
                  </span>
                ))}
                {r.intel > 0 && <span className="text-ink-3">· {fmtInt(r.intel)} intel observations</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** "N failed sign-in attempts since your last visit" (shared public counter, see lib/counter). */
function FailedSigninNotice() {
  const lastSeen = useProfileStore((s) => s.lastFailedSeen);
  const update = useProfileStore((s) => s.update);
  const [diff, setDiff] = useState<number | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (!counterEnabled) return;
    return subscribeCounter('failed-logins', (n) => {
      if (done.current) return;
      done.current = true;
      if (lastSeen != null && n > lastSeen) setDiff(n - lastSeen);
      update({ lastFailedSeen: n });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!diff) return null;
  return (
    <p className="mt-2 flex items-center gap-1.5 rounded-xs border border-danger-line bg-danger-bg px-2 py-1.5 text-xs text-ink">
      <ShieldAlert size={13} className="text-sev-critical" />
      {diff} failed sign-in {diff === 1 ? 'attempt' : 'attempts'} since your last visit.
    </p>
  );
}

/* ------------------------------------------------------------------ alerts */

interface Toast {
  id: string;
  title: string;
  body: string;
  feed: string;
  entity: string;
  lng: number;
  lat: number;
  color?: string;
}

const useToasts = create<{ toasts: Toast[]; push: (t: Toast) => void; dismiss: (id: string) => void }>((set) => ({
  toasts: [],
  push: (t) => set((s) => ({ toasts: [t, ...s.toasts.filter((x) => x.id !== t.id)].slice(0, 4) })),
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })),
}));

/**
 * Watches new earthquakes and conflict events. Anything new within the radius of a
 * watched place raises an in-app alert (and a browser notification if enabled). The first
 * load of each feed only seeds what has been seen, so opening the app never floods alerts.
 */
export function useProximityAlerts() {
  useEffect(() => {
    const seen: Record<string, Set<string> | undefined> = {};
    return useLiveStore.subscribe((s, prev) => {
      const profile = useProfileStore.getState();
      const geo = useDataStore.getState().geo;
      if (!geo) return;
      const anchors = profile.watched().flatMap((id) => {
        const c = geo.byId.get(id);
        return c ? [{ name: c.name, at: c.anchor }] : [];
      });
      for (const feed of ['quakes', 'conflict', 'ew-jamming', 'ais-anomalies', 'air-special'] as const) {
        const data = s.feeds[feed]?.data;
        if (!data || data === prev.feeds[feed]?.data) continue;
        const known = seen[feed];
        const ids = new Set(data.entities.map((e) => e.id));
        if (!known) {
          seen[feed] = ids;
          continue;
        }
        const enabledAlert =
          feed === 'quakes' ? profile.alerts.quakes : feed === 'conflict' ? profile.alerts.conflict : true;
        const activeBoxes = profile.watchboxes.filter((w) => w.enabled);
        for (const e of data.entities) {
          if (known.has(e.id) || !enabledAlert) continue;
          if (feed === 'quakes') {
            const mag = Number(e.props.find(([k]) => k === 'Magnitude')?.[1] ?? 0);
            if (mag < profile.alerts.minQuakeMag) continue;
          }
          const boxMatch = activeBoxes.find(
            (wb) => e.lng >= wb.bbox[0] && e.lng <= wb.bbox[2] && e.lat >= wb.bbox[1] && e.lat <= wb.bbox[3],
          );
          const near = boxMatch
            ? { name: boxMatch.name }
            : feed === 'quakes' || feed === 'conflict'
              ? anchors.find((a) => distanceKm(a.at, [e.lng, e.lat]) <= profile.radiusKm)
              : undefined;
          if (!near) continue;
          const toast: Toast = {
            id: `${feed}:${e.id}`,
            title: `${e.label} · ${boxMatch ? 'in' : 'near'} ${near.name}`,
            body: e.sub ?? '',
            feed,
            entity: e.id,
            lng: e.lng,
            lat: e.lat,
            color: e.color,
          };
          useToasts.getState().push(toast);
          if (profile.webhookUrl && /^https:\/\//.test(profile.webhookUrl)) {
            void fetch(profile.webhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                content: `**Ruster Ball Alert**: ${toast.title}\n${toast.body} (${e.lat.toFixed(2)}, ${e.lng.toFixed(2)})`,
                text: `Ruster Ball Alert: ${toast.title} — ${toast.body}`,
              }),
            }).catch(() => {});
          }
          if (profile.alerts.browserNotifications && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification(`Ruster Ball: ${toast.title}`, { body: toast.body, tag: toast.id });
            } catch {
              /* ignore */
            }
          }
        }
        seen[feed] = ids;
      }
    });
  }, []);
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  useEffect(() => {
    if (!toasts.length) return;
    const t = setTimeout(() => dismiss(toasts[toasts.length - 1]!.id), 20_000);
    return () => clearTimeout(t);
  }, [toasts, dismiss]);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-[124px] right-4 z-50 flex w-[320px] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto rounded-sm border border-line-strong bg-panel px-3 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
          <div className="flex items-start gap-2">
            <Bell size={13} className="mt-0.5 shrink-0" style={{ color: t.color }} />
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => {
                useGlobeStore.getState().flyTo(t.lng, t.lat, 2.4);
                useAppStore.getState().openInspector({ kind: 'live', feed: t.feed, id: t.entity });
                dismiss(t.id);
              }}
            >
              <div className="truncate text-sm font-medium text-ink">{t.title}</div>
              <div className="truncate text-xs text-ink-3">{t.body}</div>
            </button>
            <IconButton label="Dismiss" className="h-5 w-5" onClick={() => dismiss(t.id)}>
              <X size={12} />
            </IconButton>
          </div>
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- dialog */

export function ProfileDialog() {
  const geo = useDataStore((s) => s.geo);
  const p = useProfileStore();
  const [add, setAdd] = useState('');
  const countries = geo?.countries.filter((c) => c.region !== 'Antarctica') ?? [];
  const nameOf = (id: string) => geo?.byId.get(id)?.name ?? id;
  const close = () => useAppStore.getState().setOverlay('none');

  const requestNotifications = async (on: boolean) => {
    if (on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    p.update({ alerts: { ...p.alerts, browserNotifications: on && 'Notification' in window && Notification.permission === 'granted' } });
  };

  return (
    <div className="absolute inset-0 z-30 flex justify-center overflow-y-auto bg-bg/85 px-6 py-6 backdrop-blur-[2px]" onMouseDown={close}>
      <section
        role="dialog"
        aria-label="Personalize"
        onMouseDown={(e) => e.stopPropagation()}
        className="h-fit w-full max-w-[560px] rounded-sm border border-line-strong bg-panel"
      >
        <header className="flex h-11 items-center justify-between border-b border-line px-4">
          <h2 className="text-base font-semibold text-ink">Personalize</h2>
          <IconButton label="Close (Esc)" onClick={close}>
            <X size={15} />
          </IconButton>
        </header>
        <div className="flex flex-col gap-5 px-5 py-5 text-sm">
          <p className="text-xs text-ink-3">Saved only in this browser. Nothing here is uploaded, published or committed.</p>

          <section>
            <SectionTitle>You</SectionTitle>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Name for the greeting (optional)
              <input
                value={p.name}
                maxLength={40}
                onChange={(e) => p.update({ name: e.target.value })}
                className="h-8 rounded-xs border border-line bg-bg-2 px-2 text-sm text-ink"
              />
            </label>
          </section>

          <section>
            <SectionTitle>Home</SectionTitle>
            <select
              aria-label="Home country"
              value={p.home ?? ''}
              onChange={(e) => p.update({ home: e.target.value || null })}
              className="h-8 w-full rounded-xs border border-line bg-bg-2 px-2 text-sm"
            >
              <option value="">No home</option>
              {countries.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <div className="mt-2">
              <Toggle label="Open the globe on my home" checked={p.startAtHome} onChange={(v) => p.update({ startAtHome: v })} />
            </div>
          </section>

          <section>
            <SectionTitle>Watchlist</SectionTitle>
            <div className="flex flex-wrap gap-1.5">
              {p.watch.length === 0 && <span className="text-xs text-ink-3">No extra places yet.</span>}
              {p.watch.map((id) => (
                <span key={id} className="inline-flex h-7 items-center gap-1 rounded-xs border border-line-strong pl-2 pr-1 text-xs text-ink">
                  {nameOf(id)}
                  <button type="button" aria-label={`Remove ${nameOf(id)}`} className="text-ink-3 hover:text-ink" onClick={() => p.removeWatch(id)}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-1.5">
              <select
                aria-label="Add a place to watch"
                value={add}
                onChange={(e) => setAdd(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-xs border border-line bg-bg-2 px-2 text-sm"
              >
                <option value="">Add a country…</option>
                {countries
                  .filter((c) => c.id !== p.home && !p.watch.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              <Button disabled={!add} onClick={() => (p.addWatch(add), setAdd(''))}>
                <Plus size={12} /> Add
              </Button>
            </div>
            <label className="mt-3 flex flex-col gap-1 text-xs text-ink-2">
              <span className="flex justify-between">
                “Near” means within <span className="tabular text-ink">{p.radiusKm.toLocaleString()} km</span>
              </span>
              <input
                type="range"
                min={100}
                max={2000}
                step={50}
                value={p.radiusKm}
                onChange={(e) => p.update({ radiusKm: +e.target.value })}
                className="accent-accent"
              />
            </label>
          </section>

          <section>
            <SectionTitle>Alerts near my places</SectionTitle>
            <Toggle label="New earthquakes" checked={p.alerts.quakes} onChange={(v) => p.update({ alerts: { ...p.alerts, quakes: v } })} />
            {p.alerts.quakes && (
              <label className="flex items-center justify-between py-1 pl-4 text-xs text-ink-2">
                Minimum magnitude
                <select
                  value={p.alerts.minQuakeMag}
                  onChange={(e) => p.update({ alerts: { ...p.alerts, minQuakeMag: +e.target.value } })}
                  className="h-7 rounded-xs border border-line bg-bg-2 px-2 text-xs"
                >
                  {[2.5, 3.5, 4.5, 5.5, 6.5].map((m) => (
                    <option key={m} value={m}>
                      M{m}+
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Toggle label="New conflict & unrest reports" checked={p.alerts.conflict} onChange={(v) => p.update({ alerts: { ...p.alerts, conflict: v } })} />
            <Toggle
              label="Also as browser notifications"
              hint="Shows system notifications while the site is open in a tab"
              checked={p.alerts.browserNotifications}
              onChange={(v) => void requestNotifications(v)}
            />
            <p className={cx('mt-1 text-2xs text-ink-3', !p.alerts.quakes && !p.alerts.conflict && 'opacity-60')}>
              Alerts appear while Ruster Ball is open, for events new since it loaded.
            </p>
          </section>

          <section>
            <SectionTitle>Chokepoint Watchboxes (AOI Geofences)</SectionTitle>
            <div className="flex flex-wrap gap-1.5">
              {STRATEGIC_CHOKEPOINTS.map((preset) => {
                const existing = p.watchboxes.find((w) => w.id === preset.id);
                const on = !!existing?.enabled;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      const next: Watchbox[] = existing
                        ? p.watchboxes.map((w) => (w.id === preset.id ? { ...w, enabled: !w.enabled } : w))
                        : [...p.watchboxes, { ...preset, enabled: true }];
                      p.update({ watchboxes: next });
                    }}
                    className={cx(
                      'rounded-xs border px-2 py-1 text-xs',
                      on ? 'border-[#4FA3A5] bg-[#4FA3A5]/15 text-ink' : 'border-line text-ink-3 hover:text-ink',
                    )}
                  >
                    {preset.name}
                  </button>
                );
              })}
            </div>
            <label className="mt-3 flex flex-col gap-1 text-xs text-ink-2">
              Optional Discord / Slack webhook URL (https://)
              <input
                type="url"
                placeholder="https://discord.com/api/webhooks/..."
                value={p.webhookUrl}
                onChange={(e) => p.update({ webhookUrl: e.target.value.trim() })}
                className="h-8 rounded-xs border border-line bg-bg-2 px-2 text-xs text-ink"
              />
            </label>
          </section>

          <div>
            <Button onClick={close}>Done</Button>
          </div>
        </div>
      </section>
    </div>
  );
}
