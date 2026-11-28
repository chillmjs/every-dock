import type { StartPoint } from './types';

export interface Place extends StartPoint { sub: string }

const BOX = { s: 40.55, n: 40.92, w: -74.12, e: -73.7 }; // NYC + Jersey City / Hoboken
const inBox = (lat: number, lon: number) => lat > BOX.s && lat < BOX.n && lon > BOX.w && lon < BOX.e;
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** NYC's own address search (NYC Planning GeoSearch): exact street addresses in the five boroughs. */
async function nyc(q: string, signal: AbortSignal): Promise<Place[]> {
  const j = await fetch(`https://geosearch.planninglabs.nyc/v2/autocomplete?text=${encodeURIComponent(q)}`, { signal }).then((r) => r.json());
  return (j.features ?? []).slice(0, 5).map((f: { properties: { name?: string; label: string; borough?: string; postalcode?: string }; geometry: { coordinates: [number, number] } }) => ({
    lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
    label: title(f.properties.name ?? f.properties.label.split(',')[0]),
    sub: [f.properties.borough, f.properties.postalcode].filter(Boolean).join(' '),
  }));
}

/** OpenStreetMap search (Photon): places, landmarks, and New Jersey. */
async function osm(q: string, signal: AbortSignal): Promise<Place[]> {
  const j = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=40.73&lon=-73.97&bbox=${BOX.w},${BOX.s},${BOX.e},${BOX.n}`, { signal }).then((r) => r.json());
  return (j.features ?? []).filter((f: { geometry: { coordinates: [number, number] } }) => inBox(f.geometry.coordinates[1], f.geometry.coordinates[0]))
    .map((f: { properties: { name?: string; housenumber?: string; street?: string; city?: string; district?: string; postcode?: string }; geometry: { coordinates: [number, number] } }) => {
      const p = f.properties, street = [p.housenumber, p.street].filter(Boolean).join(' ');
      return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: p.name ?? street, sub: [p.name ? street : '', p.district ?? p.city].filter(Boolean).join(', ') };
    }).filter((x: Place) => x.label);
}

/** Address + place search for NYC and Jersey City. Addresses first, then places, duplicates dropped. */
export async function geocode(q: string, signal: AbortSignal): Promise<Place[]> {
  if (q.trim().length < 3) return [];
  const [a, b] = await Promise.all([nyc(q, signal).catch(() => []), osm(q, signal).catch(() => [])]);
  const out: Place[] = [];
  for (const p of [...a, ...b]) if (!out.some((o) => Math.abs(o.lat - p.lat) < 0.0005 && Math.abs(o.lon - p.lon) < 0.0005)) out.push(p);
  return out.slice(0, 6);
}
