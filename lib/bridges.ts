import { haversine } from './geo';
import type { LatLon } from './types';

/**
 * Points on the bike path of each bike-legal bridge between NYC's islands, checked against the router.
 * When the router wants to take a ferry, we send the leg through the nearest of these instead.
 */
export const BRIDGES: [string, number, number][] = [
  ['Brooklyn Bridge', 40.7041, -73.9944], ['Manhattan Bridge', 40.709, -73.992], ['Williamsburg Bridge', 40.7135, -73.9724],
  ['Queensboro Bridge', 40.759, -73.9582], ['Pulaski Bridge', 40.739, -73.9515], ['Greenpoint Ave Bridge', 40.7316, -73.939],
  ['Roosevelt Island Bridge', 40.759, -73.9465], ['Wards Island Bridge', 40.7854, -73.9374], ['Willis Ave Bridge', 40.804, -73.93],
  ['Third Ave Bridge', 40.8077, -73.9311], ['Madison Ave Bridge', 40.8139, -73.9338], ['145th St Bridge', 40.8195, -73.9346],
  ['Macombs Dam Bridge', 40.828, -73.9339], ['High Bridge', 40.8423, -73.9302], ['Washington Bridge', 40.8468, -73.9277],
  ['University Heights Bridge', 40.8628, -73.9154], ['Broadway Bridge', 40.873, -73.911],
];

/** Bridges in order of how small a detour they'd be between a and b. */
export function bridgesBetween(a: LatLon, b: LatLon, n = 3): LatLon[] {
  return BRIDGES.map(([, lat, lon]) => ({ lat, lon, d: haversine(a, { lat, lon }) + haversine({ lat, lon }, b) }))
    .sort((x, y) => x.d - y.d).slice(0, n).map(({ lat, lon }) => ({ lat, lon }));
}
