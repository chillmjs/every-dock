import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { bbox, haversine, pointInFeature } from './geo';
import { norm } from './format';
import type { Area, AreaProgress, Region, Station, StationRow, VisitedMap } from './types';

export const GBFS = 'https://gbfs.citibikenyc.com/gbfs/en/';
const REGIONS: Record<string, Region> = { '71': 'N', '70': 'J', '311': 'H' };
export const REGION_NAME: Record<Region, string> = { N: 'New York City', J: 'Jersey City', H: 'Hoboken' };

interface GbfsInfo { data: { stations: { station_id: string; name: string; lat: number; lon: number; region_id?: string }[] } }
interface GbfsStatus { last_updated: number; data: { stations: { station_id: string; is_installed: number; is_returning: number; num_bikes_available: number; num_ebikes_available?: number; num_docks_available: number }[] } }

/** Merge the two GBFS feeds into compact rows (NYC, Jersey City and Hoboken only; depots and test stations dropped). */
export function toRows(info: GbfsInfo, status: GbfsStatus): StationRow[] {
  const S = new Map(status.data.stations.map((s) => [s.station_id, s]));
  return info.data.stations
    .filter((s) => s.region_id && REGIONS[s.region_id])
    .map((s) => {
      const t = S.get(s.station_id);
      return [s.station_id, s.name, +s.lat.toFixed(6), +s.lon.toFixed(6), REGIONS[s.region_id!],
        t?.is_installed ? 1 : 0, t?.is_returning ? 1 : 0, t?.num_bikes_available ?? 0, t?.num_ebikes_available ?? 0, t?.num_docks_available ?? 0];
    });
}

const fromRow = ([id, name, lat, lon, r, inst, ret, bikes, ebikes, docks]: StationRow, live: boolean): Station => ({
  id, name, lat, lon, r, key: norm(name), installed: !!inst, renting: !!inst, returning: !!ret,
  bikes: live ? bikes : null, ebikes: live ? ebikes : null, docks: live ? docks : null, hood: '',
});

/** Live docks: our own API route first, then GBFS directly, then the list bundled with the site. */
export async function loadStations(): Promise<{ stations: Station[]; live: boolean; updated?: number; stale?: boolean }> {
  try {
    const r = await fetch('/api/stations', { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as { stations: StationRow[]; updated: number };
    return { stations: j.stations.map((row) => fromRow(row, true)), live: true, updated: j.updated, stale: r.headers.get('x-offline') === '1' };
  } catch {
    try {
      const [info, status] = await Promise.all([
        fetch(GBFS + 'station_information.json').then((r) => r.json() as Promise<GbfsInfo>),
        fetch(GBFS + 'station_status.json').then((r) => r.json() as Promise<GbfsStatus>),
      ]);
      return { stations: toRows(info, status).map((row) => fromRow(row, true)), live: true, updated: status.last_updated };
    } catch {
      const fb = (await fetch('/data/docks-fallback.json').then((r) => r.json())) as [string, number, number, Region][];
      return { stations: fb.map(([name, lat, lon, r], i) => fromRow([`fb${i}`, name, lat, lon, r, 1, 1, 0, 0, 0], false)), live: false };
    }
  }
}

/** Neighborhoods from the bundled GeoJSON, plus Jersey City and Hoboken as their own areas. */
export async function loadAreas(): Promise<Area[]> {
  const fc = (await fetch('/data/hoods.json').then((r) => r.json())) as FeatureCollection<Polygon | MultiPolygon, { n: string; b: string }>;
  const areas: Area[] = fc.features.map((f) => ({ id: `${f.properties.b}|${f.properties.n}`, name: f.properties.n, boro: f.properties.b, feature: f, bbox: bbox(f) }));
  areas.push({ id: 'NJ|Jersey City', name: 'Jersey City', boro: 'New Jersey' }, { id: 'NJ|Hoboken', name: 'Hoboken', boro: 'New Jersey' });
  return areas;
}

/** Assign each dock to the neighborhood it sits in (nearest one if it's on a pier or edge). */
export function assignAreas(stations: Station[], areas: Area[]) {
  const shaped = areas.filter((a) => a.feature && a.bbox);
  const centers = new Map(shaped.map((a) => [a.id, { lat: (a.bbox![1] + a.bbox![3]) / 2, lon: (a.bbox![0] + a.bbox![2]) / 2 }]));
  for (const s of stations) {
    if (s.r === 'J') { s.hood = 'NJ|Jersey City'; continue; }
    if (s.r === 'H') { s.hood = 'NJ|Hoboken'; continue; }
    const hit = shaped.find((a) => {
      const [x0, y0, x1, y1] = a.bbox!;
      return s.lon >= x0 && s.lon <= x1 && s.lat >= y0 && s.lat <= y1 && pointInFeature(s, a.feature!);
    });
    if (hit) { s.hood = hit.id; continue; }
    let best = '', bd = Infinity;
    for (const [id, c] of centers) { const d = haversine(s, c); if (d < bd) { bd = d; best = id; } }
    s.hood = best;
  }
}

export function areaProgress(stations: Station[], areas: Area[], visited: VisitedMap): AreaProgress[] {
  const by = new Map<string, { total: number; done: number; lat: number; lon: number }>();
  for (const s of stations) {
    const e = by.get(s.hood) ?? { total: 0, done: 0, lat: 0, lon: 0 };
    e.total++; if (visited[s.key]) e.done++; e.lat += s.lat; e.lon += s.lon;
    by.set(s.hood, e);
  }
  return areas.filter((a) => by.has(a.id)).map((area) => {
    const e = by.get(area.id)!;
    return { area, total: e.total, done: e.done, center: { lat: e.lat / e.total, lon: e.lon / e.total } };
  });
}
