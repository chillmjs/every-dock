'use client';
import { useMemo, useState } from 'react';
import { haversine } from '@/lib/geo';
import type { AreaProgress, Campaign, LatLon, Station, VisitedMap } from '@/lib/types';
import type { Cluster } from '@/lib/clusters';

type Sort = 'close' | 'left' | 'near' | 'az';
const BOROS = ['All', 'Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'New Jersey'];

export default function AreasPanel({ progress, selected, start, onSelect, onPlanHere, campaign, stations, visited, busy, onCampaign, onRideCampaign, onEndCampaign, clusters, areaName, onRideCluster, onShowCluster }: {
  progress: AreaProgress[]; selected: string; start: LatLon | null; onSelect: (id: string) => void; onPlanHere: (id: string) => void;
  campaign: Campaign | null; stations: Station[]; visited: VisitedMap; busy: boolean;
  onCampaign: (id: string) => void; onRideCampaign: (i: number) => void; onEndCampaign: () => void;
  clusters: Cluster[]; areaName: (id: string) => string; onRideCluster: (i: number) => void; onShowCluster: (i: number) => void;
}) {
  const byId = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const camp = campaign && progress.find((p) => p.area.id === campaign.area);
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
      {campaign && camp && (() => {
        const st = campaign.rides.map((r) => { const left = r.ids.filter((id) => { const s = byId.get(id); return s && !visited[s.key]; }).length; return { ...r, left }; });
        const ridesLeft = st.filter((r) => r.left > 0), minLeft = ridesLeft.reduce((a, r) => a + Math.round((r.min * r.left) / r.ids.length), 0);
        return (
          <div className="campaign">
            <div className="eyebrow">Campaign</div>
            <div className="ctitle">Finish {camp.area.name}</div>
            <p className="mute">{ridesLeft.length ? <>{ridesLeft.length} of {st.length} rides left · about {minLeft >= 90 ? `${(minLeft / 60).toFixed(1)} h` : `${minLeft} min`} · {st.reduce((a, r) => a + r.left, 0)} docks</> : <>All done. {camp.area.name} is 100% 🎉</>}</p>
            <ol className="clist">
              {st.map((r, i) => (
                <li key={i} className={r.left ? '' : 'done'}>
                  <span className="cn">{r.left ? i + 1 : '✓'}</span>
                  <span className="ci"><b>Ride {i + 1}</b> · {r.ids.length} docks · ~{r.min} min · {r.mi} mi<br />
                    <small className="mute">{r.left ? `${r.left} left · starts at ${byId.get(r.ids[0])?.name ?? ''}` : 'Done'}</small></span>
                  {r.left > 0 && <button type="button" disabled={busy} onClick={() => onRideCampaign(i)}>Ride</button>}
                </li>
              ))}
            </ol>
            <div className="cacts">
              <button type="button" disabled={busy} onClick={() => onCampaign(campaign.area)}>Re-plan what&apos;s left</button>
              <button type="button" onClick={onEndCampaign}>End campaign</button>
            </div>
          </div>
        );
      })()}
      {clusters.length > 0 && (
        <div className="clusters">
          <div className="eyebrow">Best places to ride next</div>
          <p className="mute">The densest pockets of docks you haven&apos;t been to. Take the train there, clear it, train home.</p>
          <ol>
            {clusters.map((c, i) => (
              <li key={i} onClick={() => onShowCluster(i)}>
                <span className="cnum">{c.docks}</span>
                <span className="cinfo"><b>{areaName(c.hood) || 'Cluster'}</b>{c.fromMe != null && <small> · {(c.fromMe / 1609).toFixed(1)} mi away</small>}<br />
                  <small className="mute">{c.docks} new docks within a 10-min ride{c.train ? <> · 🚇 {c.train.name} ({c.train.lines}), {c.train.walk} min walk</> : null}</small></span>
                <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); onRideCluster(i); }}>Ride it</button>
              </li>
            ))}
          </ol>
        </div>
      )}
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
                  {left > 1 && <button type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); onCampaign(p.area.id); }}>Finish it: plan every ride</button>}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
