'use client';
import { useMemo } from 'react';
import { DAYS, type Stats } from '@/lib/stats';
import { fmt, niceDate } from '@/lib/format';
import type { AreaProgress, Ride, Station, VisitedMap } from '@/lib/types';
import { CO2_KG_PER_MILE, cumulative, extremes, habits, hullSqMi, nextMilestone, rideInsights } from '@/lib/insights';

const hl = (h: number) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);
const BORO_ORDER = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'New Jersey'];

export default function StatsPanel({ stats: S, stations, visited, progress, rides, onShare }: { stats: Stats | null; stations: Station[]; visited: VisitedMap; progress: AreaProgress[]; rides: Ride[]; onShare: () => void }) {
  const done = useMemo(() => stations.filter((s) => visited[s.key]).length, [stations, visited]);
  const boros = useMemo(() => BORO_ORDER.map((b) => {
    const ps = progress.filter((p) => p.area.boro === b);
    return { b, d: ps.reduce((a, p) => a + p.done, 0), t: ps.reduce((a, p) => a + p.total, 0) };
  }).filter((x) => x.t), [progress]);
  const closest = useMemo(() => progress.filter((p) => p.done < p.total && p.done > 0).sort((a, b) => b.done / b.total - a.done / a.total).slice(0, 5), [progress]);
  const completed = progress.filter((p) => p.done >= p.total).length;
  const areaName = useMemo(() => new Map(progress.map((p) => [p.area.id, p.area.name])), [progress]);
  const series = useMemo(() => cumulative(stations, visited), [stations, visited]);
  const ext = useMemo(() => extremes(stations, visited), [stations, visited]);
  const cover = useMemo(() => {
    const v = stations.filter((s) => visited[s.key]), all = stations.filter((s) => s.r === 'N');
    return { mine: hullSqMi(v), system: hullSqMi(all) };
  }, [stations, visited]);
  const RI = useMemo(() => rideInsights(rides, stations, visited), [rides, stations, visited]);

  if (!S) return <div className="view on"><p className="mute">Loading stats…</p></div>;
  const left = stations.length - done;
  const recent = S.newDocksByMonth.slice(-6), pace = recent.reduce((a, m) => a + m[1], 0) / Math.max(1, recent.length);
  const finishYear = pace > 0 ? new Date(Date.now() + (left / pace / 12) * 365.25 * 864e5).getFullYear() : null;
  const maxG = Math.max(1, ...Object.values(S.grid));
  const peakH = S.hours.indexOf(Math.max(...S.hours));
  const peakD = DAYS.reduce((a, d) => ((S.wd[d] ?? 0) > (S.wd[a] ?? 0) ? d : a), 'Mon');
  const maxM = Math.max(1, ...S.newDocksByMonth.map((m) => m[1]));
  const ms = nextMilestone(done, stations.length);
  const H = habits(S.grid, S.rides);
  const co2 = S.miles * CO2_KG_PER_MILE;
  const t0 = series.length ? Date.parse(series[0][0]) : 0, t1 = Date.now(), maxC = series.length ? series[series.length - 1][1] : 1;
  const X = (d: string) => ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * 300, Y = (c: number) => 110 - (c / Math.max(1, maxC)) * 100;
  const linePts = series.map(([d, c], i) => `${i ? 'L' : 'M'}${X(d).toFixed(1)},${Y(c).toFixed(1)}`).join(' ') + (series.length ? ` L300,${Y(maxC).toFixed(1)}` : '');
  const maxPM = RI ? Math.max(1, ...RI.perMonth.map((m) => m[1])) : 1;
  const maxB = RI ? Math.max(1, ...RI.buckets) : 1;
  const dir = (s: Station | undefined, label: string) => s && <><dt>{label}</dt><dd>{s.name}<br /><span className="mute" style={{ fontWeight: 500, fontSize: 13 }}>{areaName.get(s.hood) ?? ''}</span></dd></>;

  return (
    <div className="view on">
      <h2>{fmt(S.rides)} rides · {fmt(done)} docks</h2>
      <p className="mute" style={{ marginTop: 0, fontSize: 14 }}>
        {niceDate(S.firstDay)} to {niceDate(S.lastDay)}. {S.synced ? 'Synced on this device.' : 'Snapshot from Nov 28, 2026. Sync to update it and unlock your top routes.'}
      </p>
      <button type="button" className="sharebtn" onClick={onShare}>📸 Share my progress <span>Story-size image with your map</span></button>
      <div className="kgrid">
        <div className="k"><p className="big-n">{Math.round(S.totalMin / 60)} h</p><span>riding ({fmt(S.totalMin)} min)</span></div>
        <div className="k"><p className="big-n">{fmt(S.miles)}+</p><span>miles dock to dock, as the crow flies</span></div>
        <div className="k"><p className="big-n">${fmt(S.spent)}</p><span>spent · {fmt(S.free)} rides were free</span></div>
        <div className="k"><p className="big-n">{Math.round((S.ebike / S.rides) * 100)}%</p><span>on e-bikes ({fmt(S.ebike)} rides)</span></div>
        <div className="k"><p className="big-n">{S.avgMin.toFixed(1)}</p><span>avg min per ride (median {Math.round(S.medMin)})</span></div>
        <div className="k"><p className="big-n">{S.streak} days</p><span>longest daily streak, to {niceDate(S.streakEnd)}</span></div>
      </div>

      <div className="card milestone">
        <div className="mrow"><span>Next milestone</span><b>{ms.next.toLocaleString()} docks</b></div>
        <div className="mbar"><i style={{ width: `${((done - ms.prev) / Math.max(1, ms.next - ms.prev)) * 100}%` }} /></div>
        <div className="mrow small"><span>{(ms.next - done).toLocaleString()} to go{pace > 0 ? ` · about ${Math.max(1, Math.ceil((ms.next - done) / pace))} month${Math.ceil((ms.next - done) / pace) === 1 ? '' : 's'} at your pace` : ''}</span><span>{ms.prev.toLocaleString()} → {ms.next.toLocaleString()}</span></div>
        {ms.reached.length > 0 && <div className="badges">{ms.reached.map((m) => <span key={m} className="badge">🏅 {m.toLocaleString()}</span>)}</div>}
      </div>

      {series.length > 1 && (
        <div className="card">
          <h3>Docks over time</h3>
          <div className="spark">
            <svg viewBox="0 0 300 112" preserveAspectRatio="none" aria-label={`From ${series[0][1]} to ${maxC} docks`}>
              <path d={`${linePts} L300,112 L0,112 Z`} className="sa" />
              <path d={linePts} className="sl" vectorEffect="non-scaling-stroke" />
            </svg>
            <span className="sy">{maxC}</span>
          </div>
          <div className="mrow small"><span>{niceDate(series[0][0])}</span><span>today</span></div>
        </div>
      )}

      <div className="card">
        <h3>How you ride</h3>
        <div className="habits">
          <div><b>{H.night}%</b><span>night owl rides<br />(9pm to 5am)</span></div>
          <div><b>{H.morning}%</b><span>early bird<br />(5 to 10am)</span></div>
          <div><b>{H.weekend}%</b><span>on weekends</span></div>
          <div><b>{H.commute}%</b><span>weekday rush hours</span></div>
        </div>
        <dl className="rec" style={{ marginTop: 12 }}>
          <dt>CO₂ saved vs driving (est.)</dt><dd>~{fmt(co2)} kg</dd>
          {S.ebike > 0 && <><dt>Avg e-bike ride cost</dt><dd>${(S.spent / S.ebike).toFixed(2)}</dd></>}
          {S.miles > 0 && <><dt>Cost per mile</dt><dd>${(S.spent / S.miles).toFixed(2)}</dd></>}
          {RI && <><dt>Round trips (same dock)</dt><dd>{fmt(RI.round)}</dd></>}
        </dl>
      </div>

      {ext && (
        <div className="card">
          <h3>Edges of your map</h3>
          <dl className="rec edges">
            {dir(ext.north, '⬆ North')}{dir(ext.south, '⬇ South')}{dir(ext.east, '➡ East')}{dir(ext.west, '⬅ West')}
          </dl>
          <p className="mute" style={{ margin: '10px 0 0', fontSize: 14 }}>Your docks span about <b>{cover.mine.toFixed(1)} sq mi</b>, roughly {Math.round((cover.mine / Math.max(1, cover.system)) * 100)}% of the NYC Citi Bike area ({cover.system.toFixed(0)} sq mi).</p>
        </div>
      )}

      {RI ? (
        <>
          {RI.home && RI.nearest.length > 0 && (
            <div className="card">
              <h3>Easy pickings near home</h3>
              <p className="mute" style={{ marginTop: 0, fontSize: 14 }}>Closest docks you haven&apos;t hit to {RI.home.name}{RI.farthest ? `. Farthest you've been from it: ${(RI.farthest.d / 1609).toFixed(1)} mi (${RI.farthest.s.name})` : ''}.</p>
              <table className="routes"><tbody>{RI.nearest.map(({ s, d }) => <tr key={s.id}><td>{s.name} <span className="mute">· {areaName.get(s.hood) ?? ''}</span></td><td>{(d / 1609).toFixed(1)} mi</td></tr>)}</tbody></table>
            </div>
          )}
          <div className="card">
            <h3>Rides each month</h3>
            <div className="bars">{RI.perMonth.map(([m, n]) => <div className="bar" key={m}><span>{new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: '2-digit' })}</span><div className="t"><i style={{ width: `${(n / maxPM) * 100}%` }} /></div><span className="n">{n}</span></div>)}</div>
          </div>
          <div className="card">
            <h3>Ride lengths</h3>
            <div className="hist">{RI.buckets.map((n, i) => <div key={i}><i style={{ height: `${(n / maxB) * 100}%` }} /><b>{n}</b><span>{['<5', '5–10', '10–15', '15–20', '20–30', '30+'][i]}</span></div>)}</div>
            <p className="mute" style={{ margin: '8px 0 0', fontSize: 13 }}>Minutes per ride</p>
            <dl className="rec" style={{ marginTop: 10 }}>
              {RI.bestDay && <><dt>Most new docks in a day</dt><dd>{RI.bestDay[1]} · {niceDate(RI.bestDay[0])}</dd></>}
              {RI.daysSinceNew != null && <><dt>Days since your last new dock</dt><dd>{RI.daysSinceNew}</dd></>}
            </dl>
          </div>
        </>
      ) : (
        <div className="card nudge"><b>Sync your rides to unlock more</b><p className="mute" style={{ margin: '4px 0 0', fontSize: 14 }}>Rides per month, ride lengths, your record day, the unvisited docks closest to home, and your top routes.</p></div>
      )}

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
