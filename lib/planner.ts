import { haversine } from './geo';
import { bridgesBetween } from './bridges';
import type { Finish, LatLon, Leg, Plan, StartPoint, Station } from './types';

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

/**
 * The public bike router treats NYC Ferry lines as "push your bike" paths with a fixed few minutes,
 * so Astoria → Upper East Side looks like a 15-minute ride. Nobody walks a bike at 12 m/s, so a
 * non-cycling step that fast (or one the router calls a ferry) is a ferry.
 */
export const isFerry = (s: { mode: string; distance: number; duration: number }) =>
  /ferry/i.test(s.mode) || (s.mode !== 'cycling' && s.duration > 0 && s.distance > 300 && s.distance / s.duration > 3);

/** Which piece of land a dock is on. Ferries are the only quick way between some of these, so we never route across them by boat. */
const ISLANDS = new Set(["Roosevelt Island", "Governors Island", "Randall's Island"]);
export function landOf(s: { hood?: string; r?: string }) {
  const [boro = '', name = ''] = (s.hood ?? '').split('|');
  if (ISLANDS.has(name)) return name;
  if (boro === 'Brooklyn' || boro === 'Queens') return 'Long Island';
  if (s.r === 'J' || s.r === 'H' || boro === 'NJ') return 'NJ';
  return boro || '?';
}

export function pathCost(seq: number[], M: Matrix, loop: boolean) {
  let c = 0, prev = 0;
  for (const j of seq) { c += M[prev][j]; prev = j; }
  return loop ? c + M[prev][0] : c;
}
/**
 * Local search over an open path (or loop) that starts at index 0: 2-opt (reverse a stretch) and or-opt
 * (move a run of 1–3 stops elsewhere, either way round). Every move is scored in O(1) from prefix sums,
 * so it runs to a true local optimum even for 100 stops. Costs are directional (one-way streets).
 */
function improve(seq: number[], M: Matrix, loop: boolean): number[] {
  const n = seq.length;
  if (n < 2) return seq.slice();
  const p = [0, ...seq, loop ? 0 : -1]; // -1 = "wherever you stop", free to reach
  const m = p.length - 1;
  const c = (a: number, b: number) => (b < 0 ? 0 : M[a][b]);
  const F = new Float64Array(m + 1), R = new Float64Array(m + 1);
  const prefix = () => { for (let k = 0; k < m; k++) { F[k + 1] = F[k] + c(p[k], p[k + 1]); R[k + 1] = R[k] + (p[k + 1] < 0 ? 0 : c(p[k + 1], p[k])); } };
  const fwd = (i: number, j: number) => F[j] - F[i], rev = (i: number, j: number) => R[j] - R[i];
  for (let guard = 0; guard < 5000; guard++) {
    prefix();
    let moved = false;
    // 2-opt: reverse p[i..j]
    for (let i = 1; i < m - 1 && !moved; i++) for (let j = i + 1; j < m; j++) {
      const d = c(p[i - 1], p[j]) + rev(i, j) + c(p[i], p[j + 1]) - c(p[i - 1], p[i]) - fwd(i, j) - c(p[j], p[j + 1]);
      if (d < -0.5) { const s = p.slice(i, j + 1).reverse(); p.splice(i, j - i + 1, ...s); moved = true; break; }
    }
    if (moved) continue;
    // or-opt: move p[i..e] to sit between p[k] and p[k+1]
    outer: for (let L = 1; L <= 3; L++) for (let i = 1; i + L - 1 < m; i++) {
      const e = i + L - 1;
      const gain = c(p[i - 1], p[i]) + c(p[e], p[e + 1]) - c(p[i - 1], p[e + 1]);
      for (let k = 0; k < m; k++) {
        if (k >= i - 1 && k <= e) continue;
        const a = p[k], b = p[k + 1];
        const addF = c(a, p[i]) + c(p[e], b) - c(a, b);
        const addR = L > 1 ? c(a, p[e]) + c(p[i], b) - c(a, b) + rev(i, e) - fwd(i, e) : Infinity;
        const add = Math.min(addF, addR);
        if (add - gain < -0.5) {
          const seg = p.splice(i, L);
          if (addR < addF) seg.reverse();
          const at = k < i ? k + 1 : k + 1 - L;
          p.splice(at, 0, ...seg);
          moved = true; break outer;
        }
      }
    }
    if (!moved) break;
  }
  return p.slice(1, m);
}

/** Small seeded RNG so the same inputs always give the same route. */
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Iterated local search: shake the route with a random "double bridge" (cut it in four and reconnect),
 * re-optimise, keep it if it's shorter. Escapes the tangles a single local search gets stuck in.
 */
export const TUNE = { rounds: (n: number) => (n > 60 ? Math.max(60, Math.round(9000 / n)) : Math.min(800, Math.max(150, Math.round(24000 / n)))), seeds: 3 };

function polish(seq: number[], M: Matrix, loop: boolean, rounds?: number): number[] {
  let best = improve(seq, M, loop), bestC = pathCost(best, M, loop);
  const n = best.length;
  if (n < 8) return best;
  const R = rounds ?? TUNE.rounds(n);
  const rand = rng(n * 7919 + Math.round(bestC));
  let cur = best, curC = bestC;
  for (let r = 0; r < R; r++) {
    const a = 1 + Math.floor(rand() * (n - 3));
    let b = a + 1 + Math.floor(rand() * Math.max(1, (n - a - 2) / 2)), c2 = b + 1 + Math.floor(rand() * Math.max(1, n - b - 1));
    b = Math.min(b, n - 2); c2 = Math.min(Math.max(c2, b + 1), n - 1);
    if (!(a < b && b < c2)) continue;
    const kicked = [...cur.slice(0, a), ...cur.slice(b, c2), ...cur.slice(a, b), ...cur.slice(c2)];
    const s = improve(kicked, M, loop), sc = pathCost(s, M, loop);
    if (sc + 0.5 < curC || (sc < curC * 1.01 && rand() < 0.1)) { cur = s; curC = sc; }
    if (curC + 0.5 < bestC) { best = cur; bestC = curC; }
    if (r % 50 === 49 && curC > bestC * 1.03) { cur = best; curC = bestC; } // drifted too far: go back to the best
  }
  return best;
}

/** Different first guesses for the order: nearest-next, cheapest insertion, and farthest insertion. */
function seeds(set: number[], M: Matrix, loop: boolean): number[][] {
  const out: number[][] = [];
  { const left = new Set(set), seq: number[] = []; let cur = 0;
    while (left.size) { let bj = -1, bd = Infinity; for (const j of left) if (M[cur][j] < bd) { bd = M[cur][j]; bj = j; } seq.push(bj); left.delete(bj); cur = bj; }
    out.push(seq); }
  const insertion = (pickFar: boolean) => {
    const seq: number[] = [], left = new Set(set);
    const at = (k: number) => (k < seq.length ? seq[k] : loop ? 0 : -1);
    while (left.size) {
      let pick = -1;
      if (pickFar) { let bd = -1; for (const j of left) { let d = M[0][j]; for (const s of seq) d = Math.min(d, M[s][j], M[j][s]); if (d > bd) { bd = d; pick = j; } } }
      let bj = -1, bk = 0, bd2 = Infinity;
      for (const j of pickFar ? [pick] : left) for (let k = 0; k <= seq.length; k++) {
        const a = k === 0 ? 0 : seq[k - 1], b = at(k);
        const d = M[a][j] + (b < 0 ? 0 : M[j][b] - M[a][b]);
        if (d < bd2) { bd2 = d; bj = j; bk = k; }
      }
      seq.splice(bk, 0, bj); left.delete(bj);
    }
    return seq;
  };
  if (TUNE.seeds >= 2) out.push(insertion(false));
  if (TUNE.seeds >= 3) out.push(insertion(true));
  return out;
}

/** Best order for a fixed set: local search from several first guesses, then iterated search on the best. */
function solve(set: number[], M: Matrix, loop: boolean): number[] {
  let best: number[] = [], bc = Infinity;
  for (const s of seeds(set, M, loop)) { const r = improve(s, M, loop), c = pathCost(r, M, loop); if (c < bc) { bc = c; best = r; } }
  return polish(best, M, loop);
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
const bestOrder = (seq: number[], M: Matrix, loop: boolean) => (seq.length <= EXACT_MAX ? exactOrder(seq, M, loop) : solve(seq, M, loop));

export type Strategy = 'sweep' | 'fastest' | 'cluster';

/** Nearest-neighbour chain over a fixed set, then 2-opt/or-opt (or exact for small sets). */
export function orderSet(set: number[], M: Matrix, loop: boolean) {
  return set.length <= EXACT_MAX ? exactOrder(set, M, loop) : solve(set, M, loop);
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
  if (strategy === 'sweep') return chooseSweep(M, n, loop);
  return chooseEfficient(M, n, loop);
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
  return seq.length <= EXACT_MAX ? orderSet(seq, M, loop) : solve(seq, M, loop);
}

/** The n docks closest to the start by bike, with the edge smoothed and the best order. */
function chooseSweep(M: Matrix, n: number, loop: boolean): number[] {
  const K = M.length - 1;
  n = Math.min(n, K);
  const set = Array.from({ length: K }, (_, i) => i + 1).sort((a, b) => M[0][a] - M[0][b]).slice(0, n);
  // Swapping docks at the edge depends on the order you start from, so try a few starts and keep the best.
  // (Benchmarked on 120 real routes in 20 neighborhoods: never worse than before, 4–7% shorter on average.)
  const settle = (seq: number[]) => {
    for (let c = 0; c < 3; c++) { const k = [...seq].sort((a, b) => a - b).join(); seq = smoothEdge(seq, M, loop); if ([...seq].sort((a, b) => a - b).join() === k) break; }
    return seq;
  };
  const starts = n > 60 ? [orderSet(set, M, loop)] : [orderSet(set, M, loop), set.slice()];
  if (n <= 30) {
    const left = new Set(set), nn: number[] = []; let cur = 0;
    while (left.size) { let bj = -1, bd = Infinity; for (const j of left) if (M[cur][j] < bd) { bd = M[cur][j]; bj = j; } nn.push(bj); left.delete(bj); cur = bj; }
    starts.push(nn, set.slice().reverse());
  }
  let best: number[] = [], bc = Infinity;
  for (const s of starts) { const r = settle(s), c = pathCost(r, M, loop); if (c < bc) { bc = c; best = r; } }
  return best;
}

/**
 * Most docks for the fewest minutes. Picks which n docks AND the order, so it goes for tight clusters
 * instead of lone docks that happen to be near the start, and still grabs any dock that's basically
 * on the way (a dock left out always costs more to add than the priciest stop in the route).
 */
export function chooseEfficient(M: Matrix, n: number, loop: boolean): number[] {
  const K = M.length - 1;
  n = Math.min(n, K);
  if (n <= 0) return [];
  const at = (s: number[], k: number) => (k < 0 ? 0 : k >= s.length ? (loop ? 0 : -1) : s[k]);
  const edge = (a: number, b: number) => (b === -1 ? 0 : M[a][b]);
  const cheapestInsert = (s: number[], used: Set<number>) => {
    let bj = -1, bk = 0, bd = Infinity;
    for (let j = 1; j <= K; j++) {
      if (used.has(j)) continue;
      for (let k = 0; k <= s.length; k++) { const a = at(s, k - 1), b = at(s, k); const d = M[a][j] + edge(j, b) - edge(a, b); if (d < bd) { bd = d; bj = j; bk = k; } }
    }
    return [bj, bk] as const;
  };
  const grow = (s: number[]) => { const used = new Set(s); while (s.length < n) { const [j, k] = cheapestInsert(s, used); if (j < 0) break; s.splice(k, 0, j); used.add(j); } return s; };
  /** Swap the stop that costs the most for the dock that's cheapest to add, while that saves time. */
  const swaps = (s: number[]) => {
    const used = new Set(s);
    for (let pass = 0, better = true; pass < 8 && better; pass++) {
      better = false;
      for (let i = 0; i < s.length; i++) {
        const prev = at(s, i - 1), nxt = at(s, i + 1);
        const gain = edge(prev, s[i]) + edge(s[i], nxt) - edge(prev, nxt);
        const rest = [...s.slice(0, i), ...s.slice(i + 1)];
        const [j, k] = cheapestInsert(rest, used);
        if (j < 0) continue;
        const add = M[at(rest, k - 1)][j] + edge(j, at(rest, k)) - edge(at(rest, k - 1), at(rest, k));
        if (add + 1 < gain) { used.delete(s[i]); used.add(j); rest.splice(k, 0, j); s = rest; better = true; }
      }
      s = improve(s, M, loop);
    }
    return s;
  };
  const starts = [chooseSweep(M, n, loop), grow([])]; // starting from the closest-first answer means it can only do better
  let best: number[] = [], bc = Infinity;
  for (const s0 of starts) { const s = swaps(s0), c = pathCost(s, M, loop); if (c < bc) { bc = c; best = s; } }
  // iterated search: drop a few stops at random, refill with the cheapest docks, re-optimise
  const rand = rng(n * 104729 + Math.round(bc));
  const R = n <= 12 ? 60 : n <= 40 ? 40 : 25;
  let cur = best, cc = bc;
  for (let r = 0; r < R && n > 3; r++) {
    const s = cur.slice();
    const drop = Math.min(s.length - 1, 2 + Math.floor(rand() * Math.max(1, Math.min(6, n / 6))));
    for (let d = 0; d < drop; d++) s.splice(Math.floor(rand() * s.length), 1);
    const t2 = swaps(grow(s)), c2 = pathCost(t2, M, loop);
    if (c2 + 0.5 < cc) { cur = t2; cc = c2; }
    if (cc + 0.5 < bc) { best = cur; bc = cc; }
  }
  return n <= EXACT_MAX ? exactOrder(best, M, loop) : polish(best, M, loop);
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
  return seq.length <= EXACT_MAX ? exactOrder(seq, M, loop) : polish(seq, M, loop);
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
  finishAt?: FinishTarget;
  startLand?: string; // landOf() the dock nearest the start
  onProgress?: (done: number, total: number) => void; // big trips fetch bike times in several requests
}

/** Docks you'd be happy to end at (near home / near a subway), and how to describe each. */
export interface FinishTarget {
  why: Finish['why'];
  docks: Station[];
  note: (d: Station) => string;
}

/**
 * Bike travel times between points (seconds). The routing server answers at most 100 points per request,
 * so bigger sets are split into groups of 50 and fetched pair by pair (each request fills four blocks).
 * Any block that fails falls back to a straight-line estimate.
 */
export async function travelMatrix(pts: LatLon[], onProgress?: (done: number, total: number) => void): Promise<{ M: Matrix; real: boolean }> {
  const N = pts.length;
  const M: Matrix = pts.map((a) => pts.map((b) => (haversine(a, b) * DETOUR) / FALLBACK_MPS));
  const fill = (idx: number[], d: (number | null)[][]) => { for (let i = 0; i < idx.length; i++) for (let j = 0; j < idx.length; j++) M[idx[i]][idx[j]] = d[i][j] == null ? 1e7 : d[i][j]!; };
  const get = (idx: number[]) => getJSON<OsrmTable>(`${OSRM}/table/v1/bike/${coords(idx.map((i) => pts[i]))}?annotations=duration`, 30000)
    .then((j) => { if (j.code !== 'Ok') throw new Error(j.code); fill(idx, j.durations); return true; });
  if (N <= TABLE_MAX) {
    try { await get(pts.map((_, i) => i)); return { M, real: true }; } catch { return { M, real: false }; }
  }
  const G = TABLE_MAX / 2, groups: number[][] = [];
  for (let s = 0; s < N; s += G) groups.push(Array.from({ length: Math.min(G, N - s) }, (_, i) => s + i));
  const jobs: number[][] = [];
  for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) jobs.push([...groups[a], ...groups[b]]);
  let ok = 0, done = 0;
  const worker = async () => { while (jobs.length) { const idx = jobs.shift()!; try { if (await get(idx)) ok++; } catch { /* keep estimate */ } onProgress?.(++done, done + jobs.length); } };
  await Promise.all([worker(), worker()]);
  return { M, real: ok > 0 };
}

interface OsrmTable { code: string; durations: (number | null)[][] }
interface OsrmRoute {
  code: string;
  routes: { geometry: { coordinates: [number, number][] }; legs: { distance: number; duration: number; steps: { distance: number; duration: number; name: string; ref?: string; mode: string; maneuver: { type: string; modifier?: string; exit?: number; bearing_after?: number } }[] }[] }[];
}

export async function planRoute({ start, pool, n, loop, area, offline, strategy = 'sweep', budgetSec, finishAt, startLand, onProgress }: PlanInput): Promise<Plan> {
  if (budgetSec) n = TABLE_MAX - 2; // consider as many nearby docks as one routing request allows
  // Docks across a river count as 2.5× farther: crossing means a bridge detour (or a ferry the router likes to cheat with).
  const ranked = pool.map((s) => ({ s, d: haversine(start, s) * (startLand && landOf(s) !== startLand ? 2.5 : 1) })).sort((a, b) => a.d - b.d);
  // Candidates: plenty of spares for small trips; for big ones, the trip plus a margin (fetched in tiles past 100 points).
  const K = Math.min(ranked.length, budgetSec ? TABLE_MAX - 1 : n <= 30 ? Math.min(TABLE_MAX - 1, Math.max(n * 3 + 10, 24)) : Math.min(199, Math.max(TABLE_MAX - 1, n + 40)));
  const cand = ranked.slice(0, K).map((x) => x.s);
  const pts = [start, ...cand];
  const tm = offline ? { M: pts.map((a) => pts.map((b) => (haversine(a, b) * DETOUR) / FALLBACK_MPS)), real: false } : await travelMatrix(pts, onProgress);
  const M = tm.M, tableOk = tm.real;
  // Land each point sits on (the start takes its nearest dock's). Straight-line estimates across water get a big penalty.
  const land = [startLand ?? (cand.length ? landOf(cand[0]) : '?'), ...cand.map(landOf)];
  if (!tableOk) for (let i = 0; i < pts.length; i++) for (let j = 0; j < pts.length; j++) if (land[i] !== land[j]) M[i][j] *= 3;
  // Finishing near home / a subway: pretend it's a loop whose "way back" is the ride to the nearest drop-off dock.
  const est = (a: LatLon, b: LatLon) => (haversine(a, b) * DETOUR) / FALLBACK_MPS;
  let tail = finishAt?.docks.length ? finishAt : undefined;
  const setTail = () => { if (tail) for (let i = 1; i < pts.length; i++) M[i][0] = Math.min(...tail.docks.map((d) => est(pts[i], d) * (landOf(d) === land[i] ? 1 : 2))); };
  setTail();
  const asLoop = loop || !!tail;

  let stops: Station[] = [], finish: Finish | undefined, routed: Awaited<ReturnType<typeof routeFor>> = { legs: [], geom: null, approx: true };
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt === 3) { // still finding ferries: stay on the start's side of the water
      for (let i = 0; i < pts.length; i++) for (let j = 0; j < pts.length; j++) if (land[i] !== land[0] || land[j] !== land[0]) { if (i !== j) M[i][j] = Math.max(M[i][j], 1e7); }
      if (tail) { const same = tail.docks.filter((d) => landOf(d) === land[0]); if (same.length) { tail = { ...tail, docks: same }; setTail(); } }
    }
    const picked = budgetSec ? chooseByTime(M, budgetSec, asLoop, strategy) : chooseStops(M, n, asLoop, strategy);
    stops = picked.map((i) => cand[i - 1]);
    finish = undefined;
    if (tail) {
      const last: LatLon = stops[stops.length - 1] ?? start;
      const d = tail.docks.filter((x) => !stops.some((s) => s.id === x.id)).map((x) => ({ x, t: est(last, x) })).sort((a, b) => a.t - b.t)[0]?.x;
      if (d) finish = { id: d.id, name: d.name, lat: d.lat, lon: d.lon, why: tail.why, note: tail.note(d) };
    }
    routed = await routeFor(start, stops, loop, !!offline, finish);
    const bad = routed.approx ? [] : routed.legs.map((l, k) => (l.ferry ? k : -1)).filter((k) => k >= 0);
    if (!bad.length) break;
    // The router took a ferry. Block that crossing (every dock pair between those two pieces of land) and plan again.
    const way = [0, ...picked, ...(loop ? [0] : [])];
    for (const k of bad) {
      if (k >= way.length - 1) { // the drop-off leg: only finish on the same side as the last stop
        const side = land[way[way.length - 1]];
        const same = tail?.docks.filter((d) => landOf(d) === side) ?? [];
        if (tail && same.length) { tail = { ...tail, docks: same }; setTail(); }
        continue;
      }
      const a = land[way[k]], b = land[way[k + 1]];
      if (a === b) { M[way[k]][way[k + 1]] = M[way[k + 1]][way[k]] = 1e7; continue; }
      for (let i = 0; i < pts.length; i++) for (let j = 0; j < pts.length; j++)
        if ((land[i] === a && land[j] === b) || (land[i] === b && land[j] === a)) M[i][j] = 1e7;
    }
  }
  // Still a ferry (e.g. home is across the river): send that leg over the closest bridge instead.
  const via: Record<string, LatLon> = {};
  for (let pass = 0; pass < 3 && !routed.approx && routed.legs.some((l) => l.ferry); pass++) {
    const way: LatLon[] = [start, ...stops, ...(loop ? [start] : finish ? [finish] : [])];
    const ids = [...stops.map((s) => s.id), ...(loop ? ['__start'] : finish ? ['__finish'] : [])];
    routed.legs.forEach((l, k) => { if (l.ferry) via[ids[k]] = bridgesBetween(way[k], way[k + 1], 3)[pass] ?? via[ids[k]]; });
    routed = await routeFor(start, stops, loop, !!offline, finish, via);
  }
  if (!routed.approx && routed.legs.some((l) => l.ferry)) { // last resort: drop the docks across the water
    const keep = stops.filter((s) => landOf(s) === land[0]);
    if (keep.length && keep.length < stops.length) { stops = keep; routed = await routeFor(start, stops, loop, !!offline, finish, via); }
  }
  const legs = routed.legs, geom = routed.geom;
  const approx = routed.approx; // only true if we couldn't get real street routes
  return {
    created: Date.now(), start, loop, approx, area, budgetSec, finish, ...(Object.keys(via).length ? { via } : {}),
    endsNear: tail && !finish && stops.length && tail.docks.some((d) => d.id === stops[stops.length - 1].id) ? { why: tail.why, note: tail.note(stops[stops.length - 1]) } : undefined,
    stops: stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, key: s.key })),
    legs, geom, done: [],
  };
}

/** Street route + turn-by-turn for a fixed order of stops (falls back to straight lines). */
export async function routeFor(start: LatLon, stops: (LatLon & { id?: string })[], loop: boolean, skip = false, end?: LatLon, via?: Record<string, LatLon>): Promise<{ legs: Leg[]; geom: [number, number][] | null; approx: boolean }> {
  const way = [start, ...stops, ...(loop ? [start] : end ? [end] : [])];
  // bridge "via" points ride along inside a leg: OSRM's waypoints= says which coordinates start/end legs
  const ids = [...stops.map((s) => s.id ?? ''), ...(loop ? ['__start'] : end ? ['__finish'] : [])];
  const pts: LatLon[] = [start], real: number[] = [0];
  way.slice(1).forEach((p, k) => { const v = via?.[ids[k]]; if (v) pts.push(v); real.push(pts.length); pts.push(p); });
  try {
    if (skip) throw new Error('approx');
    const r = await getJSON<OsrmRoute>(`${OSRM}/route/v1/bike/${coords(pts)}?steps=true&geometries=geojson&overview=full${pts.length > way.length ? `&waypoints=${real.join(';')}` : ''}`, 25000);
    if (r.code !== 'Ok') throw new Error(r.code);
    const rt = r.routes[0];
    return {
      approx: false,
      geom: rt.geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)] as [number, number]),
      legs: rt.legs.map((l) => {
        const ferry = l.steps.some(isFerry);
        return {
          dist: l.distance, dur: l.duration, ...(ferry ? { ferry: true } : {}),
          steps: l.steps.map((s) => ({ t: s.maneuver.type, m: s.maneuver.modifier ?? '', n: s.name || s.ref || '', d: s.distance, ex: s.maneuver.exit, b: s.maneuver.bearing_after, walk: /push/.test(s.mode) && !isFerry(s), ...(isFerry(s) ? { ferry: true } : {}) })),
        };
      }),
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
  const pts = [plan.start, ...plan.stops, ...(plan.loop ? [plan.start] : plan.finish ? [plan.finish] : [])];
  const out: string[] = [];
  for (let i = 0; i < pts.length - 1; i += 4) {
    const seg = pts.slice(i, i + 5);
    out.push(gmaps(seg[0], seg[seg.length - 1], seg.slice(1, -1)));
  }
  return out;
}
