import { haversine } from './geo';
import type { Leg, Plan, StartPoint, Station } from './types';

const OSRM = 'https://routing.openstreetmap.de/routed-bike';
const FALLBACK_MPS = 4.2; // ~9.4 mph, used only when routing is down
const DETOUR = 1.35;

async function getJSON<T>(url: string, ms = 20000): Promise<T> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(t);
  }
}
const coords = (pts: { lat: number; lon: number }[]) => pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

/* ---------- ordering ---------- */
type Matrix = number[][];
function pathCost(seq: number[], M: Matrix, loop: boolean) {
  let c = 0, prev = 0;
  for (const j of seq) { c += M[prev][j]; prev = j; }
  return loop ? c + M[prev][0] : c;
}
/** 2-opt + or-opt local search over an open path (or loop) that starts at index 0. */
function improve(seq: number[], M: Matrix, loop: boolean) {
  let best = seq.slice(), bestC = pathCost(best, M, loop), improved = true, guard = 0;
  while (improved && guard++ < 60) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) for (let k = i + 1; k < best.length; k++) {
      const cand = [...best.slice(0, i), ...best.slice(i, k + 1).reverse(), ...best.slice(k + 1)];
      const c = pathCost(cand, M, loop);
      if (c + 0.5 < bestC) { best = cand; bestC = c; improved = true; }
    }
    for (let i = 0; i < best.length; i++) for (let k = 0; k <= best.length; k++) {
      if (k === i || k === i + 1) continue;
      const cand = best.slice(); const [x] = cand.splice(i, 1); cand.splice(k > i ? k - 1 : k, 0, x);
      const c = pathCost(cand, M, loop);
      if (c + 0.5 < bestC) { best = cand; bestC = c; improved = true; }
    }
  }
  return best;
}
/** Pick n candidates and an order that minimises total ride time. */
export function chooseStops(M: Matrix, n: number, loop: boolean) {
  const K = M.length - 1;
  let seq: number[] = [];
  const used = new Set<number>();
  let cur = 0;
  for (let k = 0; k < n && k < K; k++) {
    let bj = -1, bd = Infinity;
    for (let j = 1; j <= K; j++) if (!used.has(j) && M[cur][j] < bd) { bd = M[cur][j]; bj = j; }
    if (bj < 0) break;
    seq.push(bj); used.add(bj); cur = bj;
  }
  seq = improve(seq, M, loop);
  let bestC = pathCost(seq, M, loop);
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < seq.length; i++) for (let j = 1; j <= K; j++) {
    if (used.has(j)) continue;
    const cand = seq.slice(); cand[i] = j;
    const c = pathCost(cand, M, loop);
    if (c + 1 < bestC) { used.delete(seq[i]); used.add(j); seq = improve(cand, M, loop); bestC = pathCost(seq, M, loop); }
  }
  return seq;
}

/* ---------- planning ---------- */
export interface PlanInput {
  start: StartPoint;
  pool: Station[]; // eligible, unvisited docks
  n: number;
  loop: boolean;
  area: string;
  offline?: boolean; // skip the routing server (e.g. preview builds)
}

interface OsrmTable { code: string; durations: (number | null)[][] }
interface OsrmRoute {
  code: string;
  routes: { geometry: { coordinates: [number, number][] }; legs: { distance: number; duration: number; steps: { distance: number; name: string; ref?: string; mode: string; maneuver: { type: string; modifier?: string; exit?: number; bearing_after?: number } }[] }[] }[];
}

export async function planRoute({ start, pool, n, loop, area, offline }: PlanInput): Promise<Plan> {
  const ranked = pool.map((s) => ({ s, d: haversine(start, s) })).sort((a, b) => a.d - b.d);
  const cand = ranked.slice(0, Math.min(ranked.length, Math.max(n * 3 + 10, 24), 90)).map((x) => x.s);
  const pts = [start, ...cand];
  let approx = !!offline;
  let M: Matrix;
  try {
    if (offline) throw new Error('offline');
    const j = await getJSON<OsrmTable>(`${OSRM}/table/v1/bike/${coords(pts)}?annotations=duration`);
    if (j.code !== 'Ok') throw new Error(j.code);
    M = j.durations.map((row) => row.map((v) => (v == null ? 1e7 : v)));
  } catch {
    approx = true;
    M = pts.map((a) => pts.map((b) => (haversine(a, b) * DETOUR) / FALLBACK_MPS));
  }
  const stops = chooseStops(M, n, loop).map((i) => cand[i - 1]);
  const way = [start, ...stops, ...(loop ? [start] : [])];
  let legs: Leg[];
  let geom: [number, number][] | null = null;
  try {
    if (approx) throw new Error('approx');
    const r = await getJSON<OsrmRoute>(`${OSRM}/route/v1/bike/${coords(way)}?steps=true&geometries=geojson&overview=full`, 25000);
    if (r.code !== 'Ok') throw new Error(r.code);
    const rt = r.routes[0];
    geom = rt.geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]);
    legs = rt.legs.map((l) => ({
      dist: l.distance, dur: l.duration,
      steps: l.steps.map((s) => ({ t: s.maneuver.type, m: s.maneuver.modifier ?? '', n: s.name || s.ref || '', d: s.distance, ex: s.maneuver.exit, b: s.maneuver.bearing_after, walk: /push/.test(s.mode) })),
    }));
  } catch {
    approx = true;
    legs = way.slice(1).map((p, i) => { const d = haversine(way[i], p) * DETOUR; return { dist: d, dur: d / FALLBACK_MPS, steps: [] }; });
  }
  return {
    created: Date.now(), start, loop, approx, area,
    stops: stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, key: s.key })),
    legs, geom, done: [],
  };
}

/** Google Maps bike directions. Phone browsers only honour ~3 waypoints, so callers chunk longer trips. */
export function gmaps(from: { lat: number; lon: number } | null, to: { lat: number; lon: number }, waypoints: { lat: number; lon: number }[] = []) {
  const p = new URLSearchParams({ api: '1', destination: `${to.lat},${to.lon}`, travelmode: 'bicycling' });
  if (from) p.set('origin', `${from.lat},${from.lon}`);
  if (waypoints.length) p.set('waypoints', waypoints.map((w) => `${w.lat},${w.lon}`).join('|'));
  return `https://www.google.com/maps/dir/?${p.toString()}`;
}

export function tripLinks(plan: Plan) {
  const pts = [plan.start, ...plan.stops, ...(plan.loop ? [plan.start] : [])];
  const out: string[] = [];
  for (let i = 0; i < pts.length - 1; i += 4) {
    const seg = pts.slice(i, i + 5);
    out.push(gmaps(seg[0], seg[seg.length - 1], seg.slice(1, -1)));
  }
  return out;
}
