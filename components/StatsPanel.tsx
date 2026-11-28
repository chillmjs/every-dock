'use client';
import { useMemo } from 'react';
import { DAYS, type Stats } from '@/lib/stats';
import { fmt, niceDate } from '@/lib/format';
import type { AreaProgress, Station, VisitedMap } from '@/lib/types';

const hl = (h: number) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const BORO_ORDER = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'New Jersey'];

export default function StatsPanel({ stats: S, stations, visited, progress }: { stats: Stats | null; stations: Station[]; visited: VisitedMap; progress: AreaProgress[] }) {
  const done = useMemo(() => stations.filter((s) => visited[s.key]).length, [stations, visited]);
  const boros = useMemo(() => BORO_ORDER.map((b) => {
    const ps = progress.filter((p) => p.area.boro === b);
    return { b, d: ps.reduce((a, p) => a + p.done, 0), t: ps.reduce((a, p) => a + p.total, 0) };
  }).filter((x) => x.t), [progress]);
  const closest = useMemo(() => progress.filter((p) => p.done < p.total && p.done > 0).sort((a, b) => b.done / b.total - a.done / a.total).slice(0, 5), [progress]);
  const completed = progress.filter((p) => p.done >= p.total).length;

  if (!S) return <div className="view on"><p className="mute">Loading stats…</p></div>;
  const left = stations.length - done;
  const recent = S.newDocksByMonth.slice(-6), pace = recent.reduce((a, m) => a + m[1], 0) / Math.max(1, recent.length);
  const finishYear = pace > 0 ? new Date(Date.now() + (left / pace / 12) * 365.25 * 864e5).getFullYear() : null;
  const maxG = Math.max(1, ...Object.values(S.grid));
  const peakH = S.hours.indexOf(Math.max(...S.hours));
  const peakD = DAYS.reduce((a, d) => ((S.wd[d] ?? 0) > (S.wd[a] ?? 0) ? d : a), 'Mon');
  const maxM = Math.max(1, ...S.newDocksByMonth.map((m) => m[1]));

  return (
    <div className="view on">
      <h2>{fmt(S.rides)} rides · {fmt(done)} docks</h2>
      <p className="mute" style={{ marginTop: 0, fontSize: 14 }}>
        {niceDate(S.firstDay)} to {niceDate(S.lastDay)}. {S.synced ? 'Synced on this device.' : 'Snapshot from Nov 28, 2026. Sync to update it and unlock your top routes.'}
      </p>
      <div className="kgrid">
        <div className="k"><p className="big-n">{Math.round(S.totalMin / 60)} h</p><span>riding ({fmt(S.totalMin)} min)</span></div>
        <div className="k"><p className="big-n">{fmt(S.miles)}+</p><span>miles dock to dock, as the crow flies</span></div>
        <div className="k"><p className="big-n">${fmt(S.spent)}</p><span>spent · {fmt(S.free)} rides were free</span></div>
        <div className="k"><p className="big-n">{Math.round((S.ebike / S.rides) * 100)}%</p><span>on e-bikes ({fmt(S.ebike)} rides)</span></div>
        <div className="k"><p className="big-n">{S.avgMin.toFixed(1)}</p><span>avg min per ride (median {Math.round(S.medMin)})</span></div>
        <div className="k"><p className="big-n">{S.streak} days</p><span>longest daily streak, to {niceDate(S.streakEnd)}</span></div>
      </div>

      <div className="card">
        <h3>The road to 100%</h3>
        <div className="bars">
          {boros.map((x) => (
            <div className="bar" key={x.b}><span>{x.b === 'New Jersey' ? 'NJ' : x.b}</span><div className="t"><i style={{ width: `${(x.d / x.t) * 100}%` }} /></div><span className="n">{x.d}/{x.t}</span></div>
          ))}
        </div>
        <dl className="rec" style={{ marginTop: 12 }}>
          <dt>Neighborhoods fully done</dt><dd>{completed} of {progress.length}</dd>
          <dt>Your pace (last 6 months)</dt><dd>{pace.toFixed(1)} new docks/mo</dd>
          {finishYear && <><dt>At that pace you finish in</dt><dd>{finishYear}</dd></>}
          <dt>To finish in a year</dt><dd>{Math.ceil(left / 52)} docks/week</dd>
          <dt>An 8-dock loop every week gets you there by</dt><dd>{new Date(Date.now() + (left / 8) * 7 * 864e5).getFullYear()}</dd>
        </dl>
      </div>

      {closest.length > 0 && (
        <div className="card">
          <h3>Closest to done</h3>
          <table className="routes"><tbody>
            {closest.map((p) => <tr key={p.area.id}><td>{p.area.name} <span className="mute">· {p.area.boro}</span></td><td>{p.total - p.done} left · {Math.round((p.done / p.total) * 100)}%</td></tr>)}
          </tbody></table>
        </div>
      )}

      <div className="card">
        <h3>Records</h3>
        <dl className="rec">
          {S.longest && <><dt>Longest ride</dt><dd>{S.longest.mi.toFixed(1)} mi · {Math.round(S.longest.min)} min</dd>
            <dt style={{ gridColumn: '1/-1', fontSize: 13.5 }}>{S.longest.s ? `${S.longest.s} → ${S.longest.e}, ` : ''}{niceDate(S.longest.day)}</dt></>}
          <dt>Busiest day</dt><dd>{S.busiest[1]} rides · {niceDate(S.busiest[0])}</dd>
          <dt>Days you rode</dt><dd>{fmt(S.activeDays)}</dd>
          <dt>Favorite hour</dt><dd>{hl(peakH)} ({S.hours[peakH]} rides)</dd>
          <dt>Favorite day</dt><dd>{peakD} ({S.wd[peakD]} rides)</dd>
          {S.uniqueBikes && <><dt>Different bikes ridden</dt><dd>{fmt(S.uniqueBikes)}</dd></>}
        </dl>
      </div>

      <div className="card">
        <h3>When you ride</h3>
        <div className="heat" role="img" aria-label={`Ride heatmap; busiest is ${peakD} around ${hl(peakH)}`}>
          <span />{Array.from({ length: 24 }, (_, i) => <span key={i} className="h">{i % 6 === 0 ? hl(i) : ''}</span>)}
          {DAYS.map((d) => [
            <span key={d}>{d}</span>,
            ...Array.from({ length: 24 }, (_, i) => { const c = S.grid[`${d}|${i}`] ?? 0; return <i key={d + i} title={`${d} ${hl(i)}: ${c} rides`} style={{ opacity: c ? 0.15 + (0.85 * c) / maxG : 0.06 }} />; }),
          ])}
        </div>
      </div>

      <div className="card">
        <h3>New docks each month</h3>
        <div className="bars">
          {S.newDocksByMonth.map(([m, n]) => (
            <div className="bar" key={m}><span>{new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: '2-digit' })}</span><div className="t"><i style={{ width: `${(n / maxM) * 100}%` }} /></div><span className="n">{n} new</span></div>
          ))}
        </div>
      </div>

      {S.topRoutes && S.topDocks && (
        <>
          <div className="card"><h3>Top routes</h3><table className="routes"><tbody>{S.topRoutes.map(([k, c]) => <tr key={k}><td>{k}</td><td>{c}×</td></tr>)}</tbody></table></div>
          <div className="card"><h3>Most-used docks</h3><table className="routes"><tbody>{S.topDocks.map((d) => <tr key={d.n}><td>{d.n}</td><td>{d.c}×</td></tr>)}</tbody></table></div>
        </>
      )}
    </div>
  );
}
