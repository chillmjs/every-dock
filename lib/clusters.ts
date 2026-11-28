import { haversine } from './geo';
import { lines, walkMin } from './subway';
import type { LatLon, Station, Subway, VisitedMap } from './types';

export interface Cluster {
  center: LatLon;
  hood: string; // area id of the densest dock
  docks: number; // unvisited docks within RADIUS
  ids: string[];
  train?: { name: string; lines: string; walk: number; at: LatLon };
  fromMe?: number; // metres
}

const RADIUS = 900; // about a 10-minute ride across

/**
 * The densest pockets of docks you haven't been to, anywhere in the system. Each one comes with the train stop
 * closest to its middle, so you can take the subway out, ride the cluster, and train home.
 */
export function findClusters(stations: Station[], visited: VisitedMap, subway: Subway[], opts: { nj: boolean; me?: LatLon | null; count?: number }): Cluster[] {
  const left = stations.filter((s) => !visited[s.key] && s.installed && (opts.nj || s.r === 'N'));
  // grid bucket for quick neighbour counts
  const cell = 0.01, key = (lat: number, lon: number) => `${Math.floor(lat / cell)},${Math.floor(lon / cell)}`;
  const grid = new Map<string, Station[]>();
  for (const s of left) { const k = key(s.lat, s.lon); (grid.get(k) ?? grid.set(k, []).get(k)!).push(s); }
  const near = (p: LatLon, r: number) => {
    const out: Station[] = [], gy = Math.floor(p.lat / cell), gx = Math.floor(p.lon / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const s of grid.get(`${gy + dy},${gx + dx}`) ?? []) if (haversine(p, s) <= r) out.push(s);
    return out;
  };
  const scored = left.map((s) => ({ s, n: near(s, RADIUS) })).sort((a, b) => b.n.length - a.n.length);
  const picked: Cluster[] = [];
  const taken = new Set<string>();
  for (const { s, n } of scored) {
    if (picked.length >= (opts.count ?? 6)) break;
    if (n.length < 6 || taken.has(s.id) || picked.some((c) => haversine(c.center, s) < RADIUS * 2.2)) continue;
    const center = { lat: n.reduce((a, x) => a + x.lat, 0) / n.length, lon: n.reduce((a, x) => a + x.lon, 0) / n.length };
    let train: Cluster['train'];
    let bd = 1200;
    for (const t of subway) { const d = haversine(center, { lat: t[2], lon: t[3] }); if (d < bd) { bd = d; train = { name: t[0], lines: lines(t[1]), walk: walkMin(d), at: { lat: t[2], lon: t[3] } }; } }
    n.forEach((x) => taken.add(x.id));
    picked.push({ center, hood: s.hood, docks: n.length, ids: n.map((x) => x.id), train, fromMe: opts.me ? haversine(opts.me, center) : undefined });
  }
  return picked;
}
