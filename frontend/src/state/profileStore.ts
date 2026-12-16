/**
 * Personal profile: home, watchlist, alerts, display name.
 *
 * Privacy: stored only in this browser (localStorage). It is never sent anywhere, never
 * committed to the repository and never included in published files.
 */
import { create } from 'zustand';

export interface Watchbox {
  id: string;
  name: string;
  /** [minLng, minLat, maxLng, maxLat] */
  bbox: [number, number, number, number];
  enabled: boolean;
}

export const STRATEGIC_CHOKEPOINTS: Watchbox[] = [
  { id: 'hormuz', name: 'Strait of Hormuz', bbox: [54.0, 24.5, 58.5, 27.5], enabled: false },
  { id: 'bab-el-mandeb', name: 'Bab el-Mandeb & Red Sea', bbox: [41.5, 11.5, 45.5, 16.0], enabled: false },
  { id: 'taiwan', name: 'Taiwan Strait', bbox: [117.5, 21.5, 122.5, 26.0], enabled: false },
  { id: 'baltic-cables', name: 'Baltic Subsea Cables', bbox: [13.0, 54.0, 25.0, 60.5], enabled: false },
  { id: 'black-sea', name: 'Black Sea', bbox: [27.5, 41.0, 41.5, 47.0], enabled: false },
  { id: 'malacca', name: 'Strait of Malacca', bbox: [98.5, 1.0, 104.5, 6.0], enabled: false },
  { id: 'bay-of-bengal', name: 'Bay of Bengal', bbox: [85.0, 14.0, 93.5, 23.0], enabled: false },
  { id: 'giuk', name: 'GIUK Gap', bbox: [-25.0, 58.0, -3.0, 66.0], enabled: false },
];

export interface Profile {
  /** Optional, used only for the greeting. */
  name: string;
  /** Home country id (ISO alpha-2 / Natural Earth id). */
  home: string | null;
  /** Watched countries (home is always watched implicitly). */
  watch: string[];
  /** Radius around each watched country's centre for "near me" counts and alerts. */
  radiusKm: number;
  alerts: { quakes: boolean; conflict: boolean; minQuakeMag: number; browserNotifications: boolean };
  /** Failed sign-in counter value seen at the last sign-in (for the "since last visit" notice). */
  lastFailedSeen: number | null;
  /** Start on home when the app opens. */
  startAtHome: boolean;
  /** AOI polygon/bbox geofence watchboxes. */
  watchboxes: Watchbox[];
  /** Optional Discord/Slack/generic webhook URL for watchbox & fusion alerts. */
  webhookUrl: string;
}

const KEY = 'rb.profile.v1';

/** Best-effort home from the browser's time zone (no network, no geolocation prompt). */
const TZ_COUNTRY: Record<string, string> = {
  'Asia/Dhaka': 'BD', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Karachi': 'PK', 'Asia/Kathmandu': 'NP',
  'Asia/Colombo': 'LK', 'Asia/Thimphu': 'BT', 'Asia/Yangon': 'MM', 'Asia/Bangkok': 'TH', 'Asia/Singapore': 'SG',
  'Asia/Kuala_Lumpur': 'MY', 'Asia/Jakarta': 'ID', 'Asia/Manila': 'PH', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'HK',
  'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Tehran': 'IR',
  'Asia/Jerusalem': 'IL', 'Europe/Istanbul': 'TR', 'Europe/London': 'GB', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE',
  'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Stockholm': 'SE', 'Europe/Warsaw': 'PL',
  'Europe/Kyiv': 'UA', 'Europe/Kiev': 'UA', 'Europe/Moscow': 'RU', 'Africa/Cairo': 'EG', 'Africa/Lagos': 'NG',
  'Africa/Nairobi': 'KE', 'Africa/Johannesburg': 'ZA', 'America/New_York': 'US', 'America/Chicago': 'US',
  'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Toronto': 'CA', 'America/Vancouver': 'CA',
  'America/Mexico_City': 'MX', 'America/Sao_Paulo': 'BR', 'America/Argentina/Buenos_Aires': 'AR',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Pacific/Auckland': 'NZ',
};

function detectHome(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (TZ_COUNTRY[tz]) return TZ_COUNTRY[tz]!;
    const region = new Intl.Locale(navigator.language).maximize().region;
    return region && /^[A-Z]{2}$/.test(region) ? region : null;
  } catch {
    return null;
  }
}

const defaults = (): Profile => {
  const home = detectHome();
  return {
    name: '',
    home,
    watch: [],
    radiusKm: 600,
    alerts: { quakes: true, conflict: true, minQuakeMag: 4.5, browserNotifications: false },
    lastFailedSeen: null,
    startAtHome: true,
    watchboxes: [],
    webhookUrl: '',
  };
};

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults(), ...(JSON.parse(raw) as Partial<Profile>) };
  } catch {
    /* ignore */
  }
  return defaults();
}

interface ProfileState extends Profile {
  update: (p: Partial<Profile>) => void;
  addWatch: (id: string) => void;
  removeWatch: (id: string) => void;
  /** Home + watchlist, de-duplicated, home first. */
  watched: () => string[];
}

const persist = (p: Profile) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
};

const pick = (s: ProfileState): Profile => ({
  name: s.name,
  home: s.home,
  watch: s.watch,
  radiusKm: s.radiusKm,
  alerts: s.alerts,
  lastFailedSeen: s.lastFailedSeen,
  startAtHome: s.startAtHome,
  watchboxes: s.watchboxes,
  webhookUrl: s.webhookUrl,
});

export const useProfileStore = create<ProfileState>((set, get) => ({
  ...load(),
  update: (p) => {
    set(p);
    persist(pick(get()));
  },
  addWatch: (id) => {
    if (get().watch.includes(id)) return;
    set({ watch: [...get().watch, id] });
    persist(pick(get()));
  },
  removeWatch: (id) => {
    set({ watch: get().watch.filter((w) => w !== id) });
    persist(pick(get()));
  },
  watched: () => {
    const { home, watch } = get();
    return [...new Set([...(home ? [home] : []), ...watch])];
  },
}));

/** Great-circle distance in km. */
export function distanceKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
