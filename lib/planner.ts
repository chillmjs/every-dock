import { haversine } from './geo';
import type { LatLon, Leg, Plan, StartPoint, Station } from './types';

const OSRM = 'https://routing.openstreetmap.de/routed-bike';
const TABLE_MAX = 100; // FOSSGIS OSRM table limit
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
export function pathCost(seq: number[], M: Matrix, loop: boolean) {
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
/** Exact shortest order (Held-Karp DP) from the start through every stop. Fine up to ~12 stops. */
export function exactOrder(stops: number[], M: Matrix, loop: boolean): number[] {
  const n = stops.length;
  if (n <= 1) return stops.slice();
  const FULL = 1 << n;
  const dp = new Float64Array(FULL * n).fill(Infinity);
  const par = new Int8Array(FULL * n).fill(-1);
  for (let i = 0; i < n; i++) dp[(1 << i) * n + i] = M[0][stops[i]];
  for (let mask = 1; mask < FULL; mask++) {
    for (let last = 0; last < n; last++) {
      const cur = dp[mask * n + last];
      if (!(mask & (1 << last)) || cur === Infinity) continue;
      for (let nx = 0; nx < n; nx++) {
        if (mask & (1 << nx)) continue;
        const nm = mask | (1 << nx), v = cur + M[stops[last]][stops[nx]];
        if (v < dp[nm * n + nx]) { dp[nm * n + nx] = v; par[nm * n + nx] = last; }
      }
    }
  }
  let best = Infinity, end = 0;
  for (let i = 0; i < n; i++) {
    const v = dp[(FULL - 1) * n + i] + (loop ? M[stops[i]][0] : 0);
    if (v < best) { best = v; end = i; }
  }
  const order: number[] = [];
  let mask = FULL - 1, cur = end;
  while (cur >= 0) { order.push(stops[cur]); const p = par[mask * n + cur]; mask &= ~(1 << cur); cur = p; }
  return order.reverse();
}

const EXACT_MAX = 12;
const bestOrder = (seq: number[], M: Matrix, loop: boolean) => (seq.length <= EXACT_MAX ? exactOrder(seq, M, loop) : improve(seq, M, loop));

export type Strategy = 'sweep' | 'fastest';

/** Nearest-neighbour chain over a fixed set, then 2-opt/or-opt (or exact for small sets). */
export function orderSet(set: number[], M: Matrix, loop: boolean) {
  if (set.length <= EXACT_MAX) return exactOrder(set, M, loop);
  const left = new Set(set), seq: number[] = [];
  let cur = 0;
  while (left.size) {
    let bj = -1, bd = Infinity;
    for (const j of left) if (M[cur][j] < bd) { bd = M[cur][j]; bj = j; }
    seq.push(bj); left.delete(bj); cur = bj;
  }
  return improve(seq, M, loop);
}

/**
 * Pick n docks and an order.
 * - 'sweep' (default): the n unvisited docks closest to your start by bike, so you clear the area with no gaps,
 *   then the shortest order through them (exact up to 12 stops).
 * - 'fastest': the fewest riding minutes per dock, even if that skips a dock that needs a small detour.
 */
export function chooseStops(M: Matrix, n: number, loop: boolean, strategy: Strategy = 'sweep') {
  const K = M.length - 1;
  n = Math.min(n, K);
  if (strategy === 'sweep') {
    const set = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => M[0][a] - M[0][b]).slice(0, n);
    return smoothEdge(orderSet(set, M, loop), M, loop);
  }
  const seeds = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => M[0][a] - M[0][b]).slice(0, Math.min(K, n <= 12 ? 6 : 2));
  let best: number[] = [], bestC = Infinity;
  for (const seed of seeds) {
    let seq = [seed];
    const used = new Set(seq);
    let cur = seed;
    while (seq.length < n) {
      let bj = -1, bd = Infinity;
      for (let j = 1; j <= K; j++) if (!used.has(j) && M[cur][j] < bd) { bd = M[cur][j]; bj = j; }
      if (bj < 0) break;
      seq.push(bj); used.add(bj); cur = bj;
    }
    seq = bestOrder(seq, M, loop);
    let c = pathCost(seq, M, loop);
    // swap in a better dock where it shortens the trip
    if (seq.length <= EXACT_MAX) {
      for (let pass = 0, improved = true; pass < 3 && improved; pass++) {
        improved = false;
        for (let i = 0; i < seq.length; i++) for (let j = 1; j <= K; j++) {
          if (used.has(j)) continue;
          const cand = seq.slice(); cand[i] = j;
          if (pathCost(improve(cand, M, loop), M, loop) + 1 < c) {
            used.delete(seq[i]); used.add(j);
            seq = bestOrder(cand, M, loop); c = pathCost(seq, M, loop); improved = true;
          }
        }
      }
    } else {
      // long trips: O(1) remove / best-insert deltas instead of re-optimising every candidate
      const at = (s: number[], k: number) => (k < 0 ? 0 : k >= s.length ? (loop ? 0 : -1) : s[k]);
      const edge = (a: number, b: number) => (b === -1 ? 0 : M[a][b]);
      for (let pass = 0, improved = true; pass < 4 && improved; pass++) {
        improved = false;
        for (let i = 0; i < seq.length; i++) {
          const prev = at(seq, i - 1), nxt = at(seq, i + 1);
          const removeGain = edge(prev, seq[i]) + edge(seq[i], nxt) - edge(prev, nxt);
          const rest = [...seq.slice(0, i), ...seq.slice(i + 1)];
          let bestJ = -1, bestPos = -1, bestAdd = Infinity;
          for (let j = 1; j <= K; j++) {
            if (used.has(j)) continue;
            for (let k = 0; k <= rest.length; k++) {
              const a = at(rest, k - 1), b = at(rest, k);
              const add = M[a][j] + edge(j, b) - edge(a, b);
              if (add < bestAdd) { bestAdd = add; bestJ = j; bestPos = k; }
            }
          }
          if (bestJ > 0 && bestAdd + 1 < removeGain) {
            used.delete(seq[i]); used.add(bestJ);
            rest.splice(bestPos, 0, bestJ); seq = rest; improved = true;
          }
        }
        seq = improve(seq, M, loop);
      }
      c = pathCost(seq, M, loop);
    }
    if (c < bestC) { bestC = c; best = seq; }
  }
  return best;
}

/**
 * A pure "closest n by bike" set has a ragged edge: docks a few seconds past the cutoff end up sitting
 * right beside the route while it detours out to an outlier on the rim. Swap rim outliers for
 * near-miss docks that are basically on the way. The inner ~70% of the set is never touched, so
 * nothing close to the start gets skipped.
 */
export function smoothEdge(seq: number[], M: Matrix, loop: boolean): number[] {
  if (seq.length < 4) return seq;
  const K = M.length - 1;
  const r = seq.map((i) => M[0][i]).sort((a, b) => a - b);
  const radius = r[r.length - 1], core = r[Math.floor(r.length * 0.7)];
  const used = new Set(seq);
  const near: number[] = [];
  for (let j = 1; j <= K; j++) if (!used.has(j) && M[0][j] <= radius * 1.4) near.push(j);
  if (!near.length) return seq;
  const at = (s: number[], k: number) => (k < 0 ? 0 : k >= s.length ? (loop ? 0 : -1) : s[k]);
  const edge = (a: number, b: number) => (b === -1 ? 0 : M[a][b]);
  for (let pass = 0, improved = true; pass < 6 && improved; pass++) {
    improved = false;
    for (let i = 0; i < seq.length; i++) {
      if (M[0][seq[i]] <= core) continue;
      const prev = at(seq, i - 1), nxt = at(seq, i + 1);
      const removeGain = edge(prev, seq[i]) + edge(seq[i], nxt) - edge(prev, nxt);
      const rest = [...seq.slice(0, i), ...seq.slice(i + 1)];
      let bestJ = -1, bestPos = -1, bestAdd = Infinity;
      for (const j of near) {
        if (used.has(j)) continue;
        for (let k = 0; k <= rest.length; k++) {
          const a = at(rest, k - 1), b = at(rest, k);
          const add = M[a][j] + edge(j, b) - edge(a, b);
          if (add < bestAdd) { bestAdd = add; bestJ = j; bestPos = k; }
        }
      }
      if (bestJ > 0 && bestAdd + 5 < removeGain) {
        used.delete(seq[i]); used.add(bestJ);
        rest.splice(bestPos, 0, bestJ); seq = rest; improved = true;
      }
    }
    seq = improve(seq, M, loop);
  }
  return seq.length <= EXACT_MAX ? orderSet(seq, M, loop) : seq;
}

/**
 * Fit as many docks as possible into a time budget (seconds), counting ~1 minute at each dock
 * and the ride back if it's a loop. 'sweep' grows outward from the start; 'fastest' always adds
 * the cheapest dock next.
 */
export function chooseByTime(M: Matrix, budget: number, loop: boolean, strategy: Strategy = 'sweep', perStop = 60) {
  const K = M.length - 1;
  const byDist = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => M[0][a] - M[0][b]);
  let seq: number[] = [];
  let cost = 0; // riding seconds of seq
  /** cheapest place to insert j: [delta, position] */
  const bestInsert = (s: number[], j: number): [number, number] => {
    let bd = Infinity, bk = 0;
    for (let k = 0; k <= s.length; k++) {
      const prev = k === 0 ? 0 : s[k - 1], next = k < s.length ? s[k] : loop ? 0 : -1;
      const d = M[prev][j] + (next === -1 ? 0 : M[j][next] - M[prev][next]);
      if (d < bd) { bd = d; bk = k; }
    }
    return [bd, bk];
  };
  const fits = (c: number, n: number) => c + perStop * n <= budget;
  if (strategy === 'sweep') {
    let misses = 0;
    for (const j of byDist) {
      let [d, k] = bestInsert(seq, j);
      if (!fits(cost + d, seq.length + 1)) {
        seq = improve(seq, M, loop); cost = pathCost(seq, M, loop);
        [d, k] = bestInsert(seq, j);
      }
      if (fits(cost + d, seq.length + 1)) { seq.splice(k, 0, j); cost += d; misses = 0; }
      else if (++misses >= 4) break;
    }
  } else {
    const left = new Set(byDist);
    while (left.size) {
      let bj = -1, bd = Infinity, bk = 0;
      for (const j of left) { const [d, k] = bestInsert(seq, j); if (d < bd) { bd = d; bj = j; bk = k; } }
      if (bj < 0 || !fits(cost + bd, seq.length + 1)) {
        const imp = improve(seq, M, loop), ic = pathCost(imp, M, loop);
        if (ic + 0.5 < cost) { seq = imp; cost = ic; continue; }
        break;
      }
      seq.splice(bk, 0, bj); cost += bd; left.delete(bj);
    }
  }
  return seq.length <= EXACT_MAX ? exactOrder(seq, M, loop) : improve(seq, M, loop);
}

/* ---------- planning ---------- */
export interface PlanInput {
  strategy?: Strategy;
  budgetSec?: number; // plan by time instead of a stop count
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

export async function planRoute({ start, pool, n, loop, area, offline, strategy = 'sweep', budgetSec }: PlanInput): Promise<Plan> {
  if (budgetSec) n = TABLE_MAX - 2; // consider as many nearby docks as the routing table allows
  const ranked = pool.map((s) => ({ s, d: haversine(start, s) })).sort((a, b) => a.d - b.d);
  // The routing server's distance table tops out at 100 points (start + 99 docks).
  const useTable = !offline && n + 1 <= TABLE_MAX - 1;
  const K = Math.min(ranked.length, useTable ? Math.min(TABLE_MAX - 1, Math.max(n * 3 + 10, 24)) : Math.max(n * 2, n + 30));
  const cand = ranked.slice(0, K).map((x) => x.s);
  const pts = [start, ...cand];
  let M: Matrix;
  let tableOk = false;
  try {
    if (!useTable) throw new Error('too big for the table');
    const j = await getJSON<OsrmTable>(`${OSRM}/table/v1/bike/${coords(pts)}?annotations=duration`);
    if (j.code !== 'Ok') throw new Error(j.code);
    M = j.durations.map((row) => row.map((v) => (v == null ? 1e7 : v)));
    tableOk = true;
  } catch {
    M = pts.map((a) => pts.map((b) => (haversine(a, b) * DETOUR) / FALLBACK_MPS));
  }
  const picked = budgetSec ? chooseByTime(M, budgetSec, loop, strategy) : chooseStops(M, n, loop, strategy);
  const stops = picked.map((i) => cand[i - 1]);
  const routed = await routeFor(start, stops, loop, !!offline);
  const legs = routed.legs, geom = routed.geom;
  const approx = routed.approx; // only true if we couldn't get real street routes
  void tableOk;
  return {
    created: Date.now(), start, loop, approx, area, budgetSec,
    stops: stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, key: s.key })),
    legs, geom, done: [],
  };
}

/** Street route + turn-by-turn for a fixed order of stops (falls back to straight lines). */
export async function routeFor(start: LatLon, stops: LatLon[], loop: boolean, skip = false): Promise<{ legs: Leg[]; geom: [number, number][] | null; approx: boolean }> {
  const way = [start, ...stops, ...(loop ? [start] : [])];
  try {
    if (skip) throw new Error('approx');
    const r = await getJSON<OsrmRoute>(`${OSRM}/route/v1/bike/${coords(way)}?steps=true&geometries=geojson&overview=full`, 25000);
    if (r.code !== 'Ok') throw new Error(r.code);
    const rt = r.routes[0];
    return {
      approx: false,
      geom: rt.geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)] as [number, number]),
      legs: rt.legs.map((l) => ({
        dist: l.distance, dur: l.duration,
        steps: l.steps.map((s) => ({ t: s.maneuver.type, m: s.maneuver.modifier ?? '', n: s.name || s.ref || '', d: s.distance, ex: s.maneuver.exit, b: s.maneuver.bearing_after, walk: /push/.test(s.mode) })),
      })),
    };
  } catch {
    return { approx: true, geom: null, legs: way.slice(1).map((p, i) => { const d = haversine(way[i], p) * DETOUR; return { dist: d, dur: d / FALLBACK_MPS, steps: [] }; }) };
  }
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
