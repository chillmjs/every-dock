import { haversine } from './geo';
import { dayNY, mi, norm, TZ } from './format';
import type { Ride, Station } from './types';

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export interface Stats {
  synced: boolean;
  rides: number;
  totalMin: number;
  avgMin: number;
  medMin: number;
  spent: number;
  free: number;
  ebike: number;
  miles: number;
  grid: Record<string, number>; // "Fri|19" -> rides
  hours: number[];
  wd: Record<string, number>;
  streak: number;
  streakEnd: string;
  busiest: [string, number];
  activeDays: number;
  firstDay: string;
  lastDay: string;
  longest: { mi: number; min: number; day: string; s?: string; e?: string } | null;
  uniqueBikes: number | null;
  newDocksByMonth: [string, number][];
  topRoutes?: [string, number][];
  topDocks?: { n: string; c: number }[];
}

/** Snapshot bundled with the site (aggregates only, no places). */
export type BakedStats = Omit<Stats, 'synced'>;

export function computeStats(rides: Ride[], stations: Station[]): Stats | null {
  if (!rides.length) return null;
  const R = [...rides].sort((a, b) => a.t - b.t);
  const byKey = new Map(stations.map((s) => [s.key, s]));
  const fmtParts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false, weekday: 'short' });
  const grid: Record<string, number> = {}, wd: Record<string, number> = Object.fromEntries(DAYS.map((d) => [d, 0]));
  const hours = Array<number>(24).fill(0), days: Record<string, number> = {}, routes: Record<string, number> = {};
  const docks: Record<string, { n: string; c: number }> = {}, months: Record<string, number> = {}, seen = new Set<string>();
  let miles = 0, spent = 0, free = 0, ebike = 0, totalMin = 0;
  let longest: { m: number; r: Ride } | null = null;
  for (const r of R) {
    const parts: Record<string, string> = {};
    fmtParts.formatToParts(new Date(r.t)).forEach((p) => (parts[p.type] = p.value));
    const h = +parts.hour % 24, w = parts.weekday;
    grid[`${w}|${h}`] = (grid[`${w}|${h}`] ?? 0) + 1; hours[h]++; wd[w] = (wd[w] ?? 0) + 1;
    const d = dayNY(r.t); days[d] = (days[d] ?? 0) + 1;
    const mo = d.slice(0, 7); months[mo] ??= 0;
    for (const n of [r.s, r.e]) {
      const k = norm(n); if (!k) continue;
      (docks[k] ??= { n, c: 0 }).c++;
      if (!seen.has(k)) { seen.add(k); months[mo]++; }
    }
    const a = byKey.get(norm(r.s)), b = byKey.get(norm(r.e));
    if (a && b && a !== b) { const m = haversine(a, b); miles += mi(m); if (!longest || m > longest.m) longest = { m, r }; }
    if (r.s && r.e && norm(r.s) !== norm(r.e)) { const k = [r.s, r.e].sort().join(' ⇄ '); routes[k] = (routes[k] ?? 0) + 1; }
    spent += r.p || 0; if (!r.p) free++; if (r.eb) ebike++; totalMin += r.min || 0;
  }
  const dk = Object.keys(days).sort();
  let streak = 0, cur = 0, prev = 0, streakEnd = dk[0];
  for (const d of dk) {
    const t = Date.parse(d + 'T12:00:00Z');
    cur = prev && Math.round((t - prev) / 864e5) === 1 ? cur + 1 : 1;
    if (cur > streak) { streak = cur; streakEnd = d; }
    prev = t;
  }
  const mins = R.map((r) => r.min).sort((a, b) => a - b);
  const newDocksByMonth: [string, number][] = [];
  let [y, m] = dk[0].split('-').map(Number);
  const [ly, lm] = dk[dk.length - 1].split('-').map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    newDocksByMonth.push([k, months[k] ?? 0]);
    if (++m > 12) { m = 1; y++; }
  }
  const busiest = Object.entries(days).sort((a, b) => b[1] - a[1])[0] as [string, number];
  return {
    synced: true, rides: R.length, totalMin, avgMin: totalMin / R.length, medMin: mins[Math.floor(mins.length / 2)],
    spent, free, ebike, miles, grid, hours, wd, streak, streakEnd, busiest, activeDays: dk.length, firstDay: dk[0], lastDay: dk[dk.length - 1],
    longest: longest ? { mi: mi(longest.m), min: longest.r.min, day: dayNY(longest.r.t), s: longest.r.s, e: longest.r.e } : null,
    uniqueBikes: new Set(R.map((r) => r.bike).filter(Boolean)).size || null,
    newDocksByMonth,
    topRoutes: Object.entries(routes).sort((a, b) => b[1] - a[1]).slice(0, 6),
    topDocks: Object.values(docks).sort((a, b) => b.c - a.c).slice(0, 6),
  };
}
