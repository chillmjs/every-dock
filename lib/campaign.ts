import { haversine } from './geo';
import { orderSet, pathCost, travelMatrix } from './planner';
import type { CampaignRide, LatLon, Station } from './types';

const PER_STOP = 60; // seconds at each dock

/**
 * Split every dock left in an area into a few rides of about `target` seconds each.
 * One good tour through all of them is cut into consecutive pieces, so each ride is compact
 * and the rides tile the neighborhood without overlapping.
 */
export async function planCampaign(docks: Station[], target = 45 * 60): Promise<CampaignRide[]> {
  if (!docks.length) return [];
  if (docks.length === 1) return [{ ids: [docks[0].id], min: 1, mi: 0 }];
  // Start the tour at the dock farthest from the middle, so the cut pieces run edge to edge.
  const c: LatLon = { lat: docks.reduce((a, d) => a + d.lat, 0) / docks.length, lon: docks.reduce((a, d) => a + d.lon, 0) / docks.length };
  const first = docks.reduce((a, d) => (haversine(c, d) > haversine(c, a) ? d : a), docks[0]);
  const rest = docks.filter((d) => d !== first);
  const pts = [first, ...rest];
  const { M } = await travelMatrix(pts);
  const tour = [0, ...orderSet(rest.map((_, i) => i + 1), M, false)];
  const legs = tour.slice(1).map((j, k) => M[tour[k]][j]);
  const total = legs.reduce((a, x) => a + x, 0) + PER_STOP * tour.length;
  let k = Math.max(1, Math.round(total / target));
  if (total / k > target * 1.15) k++; // never more than ~15% over the ride length you asked for
  const each = total / k;

  // Greedy cut aiming for equal-length pieces; the jump between pieces isn't ridden.
  const rides: number[][] = [[tour[0]]];
  let acc = PER_STOP;
  for (let i = 1; i < tour.length; i++) {
    const add = legs[i - 1] + PER_STOP;
    if (acc + add / 2 > each && rides.length < k) { rides.push([tour[i]]); acc = PER_STOP; }
    else { rides[rides.length - 1].push(tour[i]); acc += add; }
  }
  return rides.map((r) => {
    const sec = pathCost(r.slice(1).map((_, i) => i + 1), sub(M, r), false) + PER_STOP * r.length;
    let m = 0;
    for (let i = 1; i < r.length; i++) m += haversine(pts[r[i - 1]], pts[r[i]]) * 1.3;
    return { ids: r.map((i) => pts[i].id), min: Math.round(sec / 60), mi: +(m / 1609.34).toFixed(1) };
  });
}

/** Matrix restricted to one ride, with its first dock as node 0 (pathCost expects that). */
function sub(M: number[][], r: number[]) {
  return r.map((a) => r.map((b) => M[a][b]));
}
