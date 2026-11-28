import type { Subway } from '@/lib/types';

export const revalidate = 604800; // entrances barely change; refresh weekly

// MTA open data on data.ny.gov: every subway entrance (stairs, elevators, escalators), and stations as a fallback.
const ENTRANCES = 'https://data.ny.gov/resource/i9wp-a4ja.json?$select=stop_name,daytime_routes,entrance_latitude,entrance_longitude&$where=entry_allowed=%27YES%27&$limit=5000';
const STATIONS = 'https://data.ny.gov/resource/39hk-dx4f.json?$select=stop_name,daytime_routes,gtfs_latitude,gtfs_longitude&$limit=2000';

/** Subway entrances as compact [station, routes, lat, lon] rows, so walk times go to the actual stairs. */
export async function GET() {
  const headers = { 'Cache-Control': 'public, s-maxage=604800, stale-while-revalidate=86400' };
  try {
    const rows = (await fetch(ENTRANCES, { next: { revalidate } }).then((r) => r.json())) as { stop_name: string; daytime_routes: string; entrance_latitude: string; entrance_longitude: string }[];
    const out: Subway[] = [];
    for (const r of rows) {
      const lat = +(+r.entrance_latitude).toFixed(5), lon = +(+r.entrance_longitude).toFixed(5);
      if (!lat || !lon) continue;
      if (out.some((o) => o[0] === r.stop_name && Math.abs(o[2] - lat) < 0.0001 && Math.abs(o[3] - lon) < 0.0001)) continue; // same spot, one row
      out.push([r.stop_name, r.daytime_routes ?? '', lat, lon]);
    }
    if (out.length > 500) return Response.json(out, { headers });
    throw new Error('too few entrances');
  } catch {
    try {
      const rows = (await fetch(STATIONS, { next: { revalidate } }).then((r) => r.json())) as { stop_name: string; daytime_routes: string; gtfs_latitude: string; gtfs_longitude: string }[];
      return Response.json(rows.map((r) => [r.stop_name, r.daytime_routes ?? '', +(+r.gtfs_latitude).toFixed(5), +(+r.gtfs_longitude).toFixed(5)] as Subway), { headers });
    } catch {
      return Response.json({ error: 'Subway data unavailable' }, { status: 502 });
    }
  }
}
