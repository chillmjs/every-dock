import { haversine } from './geo';
import { instruction } from './directions';
import type { LatLon } from './types';

const OSRM = 'https://routing.openstreetmap.de/routed-bike';

/** One maneuver along the live route, with its own piece of geometry so we can track you along it. */
export interface NavStep {
  leg: number; // which stop this step leads to (index into the remaining stops; last may be the finish)
  t: string; m: string; n: string; ex?: number; b?: number;
  d: number; // metres
  dur: number; // seconds
  loc: LatLon; // where the maneuver happens
  geom: [number, number][]; // [lat, lon]
  walk: boolean;
}
export interface NavRoute {
  steps: NavStep[];
  targets: (LatLon & { id: string; name: string })[]; // one per leg
  geom: [number, number][];
}

interface OsrmStep { distance: number; duration: number; name: string; ref?: string; mode: string; geometry: { coordinates: [number, number][] }; maneuver: { type: string; modifier?: string; exit?: number; bearing_after?: number; location: [number, number] } }

/** Fresh bike route from where you are through the stops you have left. */
export async function navRoute(from: LatLon, targets: NavRoute['targets'], via?: Record<string, LatLon>): Promise<NavRoute> {
  const pts: LatLon[] = [from], real: number[] = [0];
  for (const tg of targets) { const v = via?.[tg.id]; if (v) pts.push(v); real.push(pts.length); pts.push(tg); }
  const url = `${OSRM}/route/v1/bike/${pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';')}?steps=true&geometries=geojson&overview=full${pts.length > targets.length + 1 ? `&waypoints=${real.join(';')}` : ''}`;
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 15000);
  try {
    const j = await fetch(url, { signal: c.signal }).then((r) => r.json());
    if (j.code !== 'Ok') throw new Error(j.code);
    const rt = j.routes[0];
    const steps: NavStep[] = [];
    rt.legs.forEach((l: { steps: OsrmStep[] }, leg: number) => {
      for (const s of l.steps) {
        steps.push({
          leg, t: s.maneuver.type, m: s.maneuver.modifier ?? '', n: s.name || s.ref || '', ex: s.maneuver.exit, b: s.maneuver.bearing_after,
          d: s.distance, dur: s.duration, loc: { lat: s.maneuver.location[1], lon: s.maneuver.location[0] },
          geom: s.geometry.coordinates.map(([x, y]) => [y, x] as [number, number]), walk: /push/.test(s.mode),
        });
      }
    });
    return { steps, targets, geom: rt.geometry.coordinates.map(([x, y]: [number, number]) => [y, x] as [number, number]) };
  } finally { clearTimeout(t); }
}

/** Closest point on segment ab to p (flat-earth, fine at city scale). Returns distance in metres and fraction along. */
function projSeg(p: LatLon, a: [number, number], b: [number, number]) {
  const k = Math.cos((p.lat * Math.PI) / 180), R = 111320;
  const ax = a[1] * k * R, ay = a[0] * R, bx = b[1] * k * R, by = b[0] * R, px = p.lon * k * R, py = p.lat * R;
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const f = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  const qx = ax + f * dx, qy = ay + f * dy;
  return { off: Math.hypot(px - qx, py - qy), f, segLen: Math.sqrt(L2), pt: [qy / R, qx / k / R] as [number, number] };
}

export interface Fix { step: number; off: number; leftInStep: number; snapped: [number, number]; segIdx: number }

/** Where you are on the route: searches the current step and the next few, so it never jumps backwards. */
export function locate(route: NavRoute, p: LatLon, from: number): Fix | null {
  let best: Fix | null = null;
  for (let i = Math.max(0, from); i < Math.min(route.steps.length, from + 6); i++) {
    const g = route.steps[i].geom;
    if (g.length < 2) continue;
    let walked = 0;
    const total = g.slice(1).reduce((a, q, k) => a + haversine({ lat: g[k][0], lon: g[k][1] }, { lat: q[0], lon: q[1] }), 0);
    for (let k = 0; k < g.length - 1; k++) {
      const r = projSeg(p, g[k], g[k + 1]);
      const pen = (i - from) * 4; // slight preference for the step you're already on
      if (!best || r.off + pen < best.off + (best.step - from) * 4) best = { step: i, off: r.off, leftInStep: Math.max(0, total - walked - r.f * r.segLen), snapped: r.pt, segIdx: k };
      walked += r.segLen;
    }
  }
  return best;
}

/** Remaining route geometry from your snapped position. */
export function remainingLine(route: NavRoute, fix: Fix): [number, number][] {
  const out: [number, number][] = [fix.snapped, ...route.steps[fix.step].geom.slice(fix.segIdx + 1)];
  for (let i = fix.step + 1; i < route.steps.length; i++) out.push(...route.steps[i].geom.slice(1));
  return out;
}

export function arrow(t: string, m: string) {
  if (t === 'arrive') return '⚑';
  if (t === 'depart') return '⬆';
  if (t.includes('roundabout') || t.includes('rotary')) return '⟳';
  if (m === 'uturn') return '⮌';
  return ({ left: '⬅', right: '➡', 'slight left': '⬉', 'slight right': '⬈', 'sharp left': '⬋', 'sharp right': '⬊', straight: '⬆' } as Record<string, string>)[m] ?? '⬆';
}

/** Spoken-length distance in the units NYC riders think in. */
export function sayDist(m: number) {
  const ft = m * 3.281;
  if (ft < 900) return `${Math.max(50, Math.round(ft / 50) * 50)} feet`;
  const mi = m / 1609.34;
  return mi < 0.3 ? 'a quarter mile' : mi < 0.6 ? 'half a mile' : `${mi.toFixed(1)} miles`;
}

export function stepText(s: NavStep, dest: string) {
  const ins = instruction({ t: s.t, m: s.m, n: s.n, d: s.d, ex: s.ex, b: s.b }, dest);
  return { ...ins, full: ins.street ? `${ins.text} ${ins.street}` : ins.text };
}

/** Text to speech, one sentence at a time; newer guidance cuts off older. */
export function speak(text: string) {
  try {
    const ss = window.speechSynthesis; if (!ss) return;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.02; u.lang = 'en-US';
    ss.speak(u);
  } catch { /* no voice on this device */ }
}
