export const TZ = 'America/New_York';

export const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const mi = (m: number) => m / 1609.344;

/** YYYY-MM-DD in New York time */
export const dayNY = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });

export const niceDate = (d: string) =>
  new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function fmtDist(m: number) {
  const v = mi(m);
  if (v < 0.1) return `${Math.max(10, Math.round((m * 3.281) / 10) * 10)} ft`;
  return `${v.toFixed(v < 10 ? 1 : 0)} mi`;
}

export function fmtDur(s: number) {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
