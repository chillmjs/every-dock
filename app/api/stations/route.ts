import { GBFS, toRows } from '@/lib/stations';

export const dynamic = 'force-dynamic';

/** Proxies Citi Bike's public GBFS feed: one small payload, cached at the edge for 30 seconds. */
export async function GET() {
  try {
    const [info, status] = await Promise.all([
      fetch(GBFS + 'station_information.json', { next: { revalidate: 3600 } }).then((r) => r.json()),
      fetch(GBFS + 'station_status.json', { cache: 'no-store' }).then((r) => r.json()),
    ]);
    return Response.json(
      { updated: status.last_updated, stations: toRows(info, status) },
      { headers: { 'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=120' } },
    );
  } catch {
    return Response.json({ error: 'Citi Bike feed unavailable' }, { status: 502 });
  }
}
