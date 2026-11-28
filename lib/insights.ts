import { haversine } from './geo';
import { dayNY, norm } from './format';
import type { LatLon, Ride, Station, VisitedMap } from './types';

export const MILESTONES = [50, 100, 250, 500, 750, 1000, 1500, 2000];

export function nextMilestone(done: number, total: number) {
  const list = [...MILESTONES.filter((m) => m < total), total];
  const next = list.find((m) => m > done) ?? total;
  const prev = [...list].reverse().find((m) => m <= done) ?? 0;
  return { next, prev, reached: list.filter((m) => m <= done) };
}

/** Docks visited over time, from each dock's first-visit date. */
export function cumulative(stations: Station[], visited: VisitedMap): [string, number][] {
  const firsts = stations.map((s) => visited[s.key]?.first).filter(Boolean).sort() as string[];
  const out: [string, number][] = [];
  firsts.forEach((d, i) => { if (out.length && out[out.length - 1][0] === d) out[out.length - 1][1] = i + 1; else out.push([d, i + 1]); });
  return out;
}

/** Your farthest-flung docks in each direction. */
export function extremes(stations: Station[], visited: VisitedMap) {
  const v = stations.filter((s) => visited[s.key]);
  if (!v.length) return null;
  const by = (f: (s: Station) => number) => v.reduce((a, b) => (f(b) > f(a) ? b : a));
  return { north: by((s) => s.lat), south: by((s) => -s.lat), east: by((s) => s.lon), west: by((s) => -s.lon) };
}

/** Area of the convex hull around a set of points, in square miles. */
export function hullSqMi(pts: LatLon[]) {
  if (pts.length < 3) return 0;
  const k = Math.cos((40.73 * Math.PI) / 180);
  const P = pts.map((p) => [p.lon * 69.17 * k, p.lat * 69.05] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const p of P) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of [...P].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  const h = lower.slice(0, -1).concat(upper.slice(0, -1));
  let a = 0;
  for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}

/** Habits from the weekday × hour grid (works with the snapshot too). */
export function habits(grid: Record<string, number>, rides: number) {
  let night = 0, morning = 0, weekend = 0, commute = 0;
  for (const [k, c] of Object.entries(grid)) {
    const [d, hs] = k.split('|'), h = +hs;
    if (h >= 21 || h < 5) night += c;
    if (h >= 5 && h < 10) morning += c;
    if (d === 'Sat' || d === 'Sun') weekend += c;
    else if ((h >= 7 && h < 10) || (h >= 16 && h < 19)) commute += c;
  }
  const pct = (x: number) => Math.round((x / Math.max(1, rides)) * 100);
  return { night: pct(night), morning: pct(morning), weekend: pct(weekend), commute: pct(commute) };
}

/** Things that need the full ride list (after a sync). */
export function rideInsights(rides: Ride[], stations: Station[], visited: VisitedMap) {
  if (!rides.length) return null;
  const R = [...rides].sort((a, b) => a.t - b.t);
  const perMonth: Record<string, number> = {};
  const buckets = [0, 0, 0, 0, 0, 0]; // <5, 5-10, 10-15, 15-20, 20-30, 30+
  const seen = new Set<string>(), newByDay: Record<string, number> = {}, use: Record<string, number> = {};
  let round = 0, lastNew = '';
  for (const r of R) {
    const d = dayNY(r.t);
    perMonth[d.slice(0, 7)] = (perMonth[d.slice(0, 7)] ?? 0) + 1;
    const m = r.min;
    buckets[m < 5 ? 0 : m < 10 ? 1 : m < 15 ? 2 : m < 20 ? 3 : m < 30 ? 4 : 5]++;
    if (r.s && norm(r.s) === norm(r.e)) round++;
    for (const n of [r.s, r.e]) {
      const k = norm(n); if (!k) continue;
      use[k] = (use[k] ?? 0) + 1;
      if (!seen.has(k)) { seen.add(k); newByDay[d] = (newByDay[d] ?? 0) + 1; lastNew = d; }
    }
  }
  const bestDay = Object.entries(newByDay).sort((a, b) => b[1] - a[1])[0];
  const byKey = new Map(stations.map((s) => [s.key, s]));
  const homeKey = Object.entries(use).sort((a, b) => b[1] - a[1])[0]?.[0];
  const home = homeKey ? byKey.get(homeKey) : undefined;
  const nearest = home
    ? stations.filter((s) => !visited[s.key] && s.installed !== false).map((s) => ({ s, d: haversine(home, s) })).sort((a, b) => a.d - b.d).slice(0, 5)
    : [];
  const farthest = home
    ? stations.filter((s) => visited[s.key]).map((s) => ({ s, d: haversine(home, s) })).sort((a, b) => b.d - a.d)[0]
    : undefined;
  return {
    perMonth: Object.entries(perMonth),
    buckets,
    round,
    bestDay: bestDay as [string, number] | undefined,
    daysSinceNew: lastNew ? Math.max(0, Math.round((Date.parse(dayNY(Date.now())) - Date.parse(lastNew)) / 864e5)) : null,
    home, nearest, farthest,
  };
}

export const CO2_KG_PER_MILE = 0.4; // average US passenger car, EPA estimate
