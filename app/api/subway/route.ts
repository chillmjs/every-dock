import type { Subway } from '@/lib/types';

export const revalidate = 604800; // stations barely change; refresh weekly

const SRC = 'https://data.ny.gov/resource/39hk-dx4f.json?$select=stop_name,daytime_routes,gtfs_latitude,gtfs_longitude&$limit=2000';

/** MTA subway stations (NY Open Data) as compact [name, routes, lat, lon] rows. */
export async function GET() {
  try {
    const rows = (await fetch(SRC, { next: { revalidate } }).then((r) => r.json())) as { stop_name: string; daytime_routes: string; gtfs_latitude: string; gtfs_longitude: string }[];
    const out: Subway[] = rows.map((r) => [r.stop_name, r.daytime_routes ?? '', +(+r.gtfs_latitude).toFixed(5), +(+r.gtfs_longitude).toFixed(5)]);
    return Response.json(out, { headers: { 'Cache-Control': 'public, s-maxage=604800, stale-while-revalidate=86400' } });
  } catch {
    return Response.json({ error: 'Subway data unavailable' }, { status: 502 });
  }
}
