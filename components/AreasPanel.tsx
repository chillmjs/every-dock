'use client';
import { useMemo, useState } from 'react';
import { haversine } from '@/lib/geo';
import type { AreaProgress, LatLon } from '@/lib/types';

type Sort = 'close' | 'left' | 'near' | 'az';
const BOROS = ['All', 'Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'New Jersey'];

export default function AreasPanel({ progress, selected, start, onSelect, onPlanHere }: {
  progress: AreaProgress[]; selected: string; start: LatLon | null; onSelect: (id: string) => void; onPlanHere: (id: string) => void;
}) {
  const [boro, setBoro] = useState('All');
  const [sort, setSort] = useState<Sort>('close');
  const list = useMemo(() => {
    const l = progress.filter((p) => boro === 'All' || p.area.boro === boro);
    const pct = (p: AreaProgress) => p.done / p.total;
    const cmp: Record<Sort, (a: AreaProgress, b: AreaProgress) => number> = {
      close: (a, b) => (pct(a) >= 1 ? 1 : 0) - (pct(b) >= 1 ? 1 : 0) || pct(b) - pct(a) || (a.total - a.done) - (b.total - b.done),
      left: (a, b) => (b.total - b.done) - (a.total - a.done),
      near: (a, b) => (start ? haversine(start, a.center) - haversine(start, b.center) : 0),
      az: (a, b) => a.area.name.localeCompare(b.area.name),
    };
    return [...l].sort(cmp[sort]);
  }, [progress, boro, sort, start]);
  const totals = useMemo(() => list.reduce((a, p) => ({ d: a.d + p.done, t: a.t + p.total, c: a.c + (p.done >= p.total ? 1 : 0) }), { d: 0, t: 0, c: 0 }), [list]);

  return (
    <div className="view on">
      <div className="seg" role="group" aria-label="Borough">
        {BOROS.map((b) => <button key={b} type="button" aria-pressed={boro === b} onClick={() => setBoro(b)}>{b}</button>)}
      </div>
      <p className="mute" style={{ margin: '2px 0 8px', fontSize: 14 }}>
        {list.length} areas · {totals.d.toLocaleString()} of {totals.t.toLocaleString()} docks · {totals.c} fully done
      </p>
      <div className="sortrow">
        <label className="lab" htmlFor="areaSort">Sort</label>
        <select id="areaSort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="close">Closest to done</option><option value="left">Most docks left</option>
          <option value="near" disabled={!start}>Nearest to my start</option><option value="az">A to Z</option>
        </select>
      </div>
      <ul className="areas">
        {list.map((p) => {
          const pct = p.done / p.total, sel = p.area.id === selected, left = p.total - p.done;
          return (
            <li key={p.area.id} className={`${pct >= 1 ? 'done' : ''}${sel ? ' sel' : ''}`} onClick={() => onSelect(p.area.id)}>
              <span><span className="an">{p.area.name}</span><br /><span className="ab">{p.area.boro}{start ? ` · ${(haversine(start, p.center) / 1609).toFixed(1)} mi away` : ''}</span></span>
              <span className="ap">{Math.round(pct * 100)}%<small>{pct >= 1 ? 'done ✓' : `${left} left`}</small></span>
              <span className="pb"><i style={{ width: `${pct * 100}%` }} /></span>
              {sel && left > 0 && (
                <span className="areacta">
                  <button type="button" className="pri" onClick={(e) => { e.stopPropagation(); onPlanHere(p.area.id); }}>Plan a route here</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
