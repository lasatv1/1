export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;

export async function getJson<T>(url: string, signal: AbortSignal, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { signal, ...init });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const fmtTime = (t: number | string) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + 'Z';

export const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
};
