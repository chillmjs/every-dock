import { haversine } from './geo';
import type { LatLon, Station, Subway } from './types';

let cache: Promise<Subway[]> | null = null;

/** Every train stop near Citi Bike: MTA subway (API route, falling back to NY Open Data), plus PATH, LIRR,
 *  Metro-North, Hudson-Bergen Light Rail and NJ Transit from OpenStreetMap, bundled with the site. */
export function loadSubway(): Promise<Subway[]> {
  cache ??= Promise.all([loadMta(), fetch('/data/trains.json').then((r) => r.json() as Promise<Subway[]>).catch(() => [] as Subway[])])
    .then(([a, b]) => [...a, ...b])
    .catch((e) => { cache = null; throw e; });
  return cache;
}

/** How to show a station's lines: subway letters as "N·W", rail lines by name. */
export const lines = (r: string) => (/^[A-Z0-9]( [A-Z0-9])*$/.test(r.trim()) ? r.trim().replace(/ /g, '·') : r);

function loadMta(): Promise<Subway[]> {
  return fetch('/api/subway')
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .catch(() => fetch('https://data.ny.gov/resource/39hk-dx4f.json?$limit=2000').then((r) => r.json())
      .then((rows: { stop_name: string; daytime_routes: string; gtfs_latitude: string; gtfs_longitude: string }[]) =>
        rows.map((r) => [r.stop_name, r.daytime_routes ?? '', +r.gtfs_latitude, +r.gtfs_longitude] as Subway)));
}

const WALK_MPS = 1.35;
export const walkMin = (m: number) => Math.max(1, Math.round((m * 1.25) / WALK_MPS / 60));

/** Docks with room to park within `radius` metres of a train entrance (or station), each tagged with the closest one. */
export function docksNearSubway(stations: Station[], subway: Subway[], radius = 250) {
  const out: { s: Station; stop: Subway; d: number }[] = [];
  for (const s of stations) {
    if (!s.installed || !s.returning || (s.docks != null && s.docks < 2)) continue;
    let best: Subway | null = null, bd = radius;
    for (const st of subway) {
      if (Math.abs(st[2] - s.lat) > 0.004 || Math.abs(st[3] - s.lon) > 0.005) continue;
      const d = haversine(s, { lat: st[2], lon: st[3] });
      if (d < bd) { bd = d; best = st; }
    }
    if (best) out.push({ s, stop: best, d: bd });
  }
  return out;
}

/** Docks with room near a point (home). Widens the search until it finds a few. */
export function docksNear(stations: Station[], p: LatLon) {
  const ok = stations.filter((s) => s.installed && s.returning && (s.docks == null || s.docks >= 2));
  for (const r of [400, 800, 1600]) {
    const near = ok.filter((s) => haversine(p, s) <= r);
    if (near.length >= 2 || r === 1600) return near.length ? near : ok.map((s) => ({ s, d: haversine(p, s) })).sort((a, b) => a.d - b.d).slice(0, 3).map((x) => x.s);
  }
  return [];
}
