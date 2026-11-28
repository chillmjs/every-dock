import { dayNY, norm } from './format';
import type { Ride, VisitedMap } from './types';

/** A dock counts as visited if any ride started or ended there (or you marked it by hand). */
export function buildVisited(baked: Record<string, string>, rides: Ride[], manual: Record<string, string>): VisitedMap {
  const m: VisitedMap = {};
  for (const [n, d] of Object.entries(baked)) m[norm(n)] = { first: d, count: 0, src: 'acct' };
  for (const r of rides) {
    for (const n of [r.s, r.e]) {
      const k = norm(n);
      if (!k) continue;
      const d = dayNY(r.t);
      const e = m[k];
      if (!e) m[k] = { first: d, count: 1, src: 'acct' };
      else { e.count++; if (d < e.first) e.first = d; }
    }
  }
  for (const [k, d] of Object.entries(manual)) if (!m[k]) m[k] = { first: d, count: 0, src: 'hand' };
  return m;
}
