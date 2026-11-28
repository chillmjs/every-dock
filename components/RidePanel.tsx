'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import AddressSearch from './AddressSearch';
import { geocode, type Place } from '@/lib/geocode';
import { gmaps, tripLinks } from '@/lib/planner';
import { instruction, tidySteps } from '@/lib/directions';
import { clamp, fmtDist, fmtDur, mi, norm, plural } from '@/lib/format';
import { haversine } from '@/lib/geo';
import type { AreaProgress, LatLon, Plan, Prefs, StartPoint, Station } from '@/lib/types';

interface Props {
  stations: Station[]; live: boolean; areas: AreaProgress[]; start: StartPoint | null; plan: Plan | null; prefs: Prefs; planning: boolean; me: LatLon | null; newLeft: number;
  onBike: (kind: 'ebike' | 'classic') => void; onSetHome: (h: StartPoint) => void;
  onPrefs: (p: Partial<Prefs>) => void; onStart: (s: StartPoint) => void; onLocate: () => void; onPlan: () => void; onReplanFromMe: () => void;
  onToggleDone: (id: string) => void; onSwap: (id: string) => void; onClear: () => void;
  tracking: boolean; follow: boolean; arrivedId: string; onStartRide: () => void; onNav: () => void; onStopRide: () => void; onFollow: () => void; onFocusStop: (p: LatLon) => void;
}

const TAX = 1.08875; // NYC sales tax on rides

export default function RidePanel(p: Props) {
  const { plan, prefs, stations } = p;
  const [q, setQ] = useState<string | null>(null);
  const [hi, setHi] = useState(0);
  const byId = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);

  const sugg = useMemo(() => {
    if (q == null || !q.trim()) return [];
    const nq = norm(q), words = nq.split(' ');
    return stations
      .filter((s) => words.every((w) => s.key.includes(w)))
      .map((s) => ({ s, score: (s.key.startsWith(nq) ? 0 : 1) + (p.start ? haversine(p.start, s) / 1e6 : 0) }))
      .sort((a, b) => a.score - b.score).slice(0, 8).map((x) => x.s);
  }, [q, stations, p.start]);
  const pick = (s: Station) => { p.onStart({ lat: s.lat, lon: s.lon, label: s.name, sid: s.id }); setQ(null); };
  /* addresses and places alongside dock names */
  const [places, setPlaces] = useState<Place[]>([]);
  const gctl = useRef<AbortController | null>(null);
  useEffect(() => {
    if (q == null || q.trim().length < 4) { setPlaces([]); return; }
    const t = setTimeout(async () => {
      gctl.current?.abort(); const c = new AbortController(); gctl.current = c;
      try { const r = await geocode(q, c.signal); if (!c.signal.aborted) setPlaces(r.slice(0, sugg.length >= 4 ? 3 : 5)); } catch { /* offline */ }
    }, 300);
    return () => clearTimeout(t);
  }, [q, sugg.length]);
  const pickPlace = (pl: Place) => { p.onStart({ lat: pl.lat, lon: pl.lon, label: pl.label }); setQ(null); setPlaces([]); };
  const nDock = sugg.length;
  const all = nDock + places.length;

  const startDock = p.start?.sid ? byId.get(p.start.sid) : undefined;
  const sortedAreas = useMemo(() => [...p.areas].filter((a) => a.done < a.total).sort((a, b) => a.area.name.localeCompare(b.area.name)), [p.areas]);

  /* plan numbers */
  const done = new Set(plan?.done ?? []);
  const curIdx = plan ? plan.stops.findIndex((s) => !done.has(s.id)) : -1;
  const rideSec = plan ? plan.legs.reduce((a, l) => a + l.dur, 0) : 0;
  const dist = plan ? plan.legs.reduce((a, l) => a + l.dist, 0) : 0;
  const legCost = (dur: number) => Math.ceil(dur / 60) * prefs.rate * TAX;
  const cost = plan ? plan.legs.reduce((a, l) => a + legCost(l.dur), 0) : 0;
  const cur = plan && curIdx >= 0 ? plan.stops[curIdx] : null;
  const curFrom = plan && curIdx >= 0 ? (curIdx === 0 ? plan.start : plan.stops[curIdx - 1]) : null;
  const curStation = cur ? byId.get(cur.id) : undefined;
  const areaName = (id: string) => p.areas.find((a) => a.area.id === id)?.area.name;
  /** For a full dock: the closest dock with room to park, so you can walk over and undock there. */
  const parkNear = (s: { lat: number; lon: number; id: string }) => stations
    .filter((x) => x.id !== s.id && x.installed && x.returning && (x.docks ?? 0) > 0)
    .map((x) => ({ x, d: haversine(s, x) })).sort((a, b) => a.d - b.d)[0];

  return (
    <div className="view on">
      {plan && cur && curFrom && (
        <div className={`next${p.tracking && p.me && (p.arrivedId === cur.id || haversine(p.me, cur) < 40) ? ' arrived' : ''}`}>
          <div className="eyebrow">Next stop · {curIdx + 1} of {plan.stops.length}</div>
          <div className="nm">{cur.name}</div>
          {p.tracking && p.me && (
            p.arrivedId === cur.id || haversine(p.me, cur) < 40
              ? <div className="here">📍 You&apos;re here. Dock it, then tap Got it.</div>
              : <div className="live"><span className="dot" />{fmtDist(haversine(p.me, cur))} away</div>
          )}
          <div className="meta">
            {fmtDist(plan.legs[curIdx].dist)} · {fmtDur(plan.legs[curIdx].dur)} by bike
            {curStation && p.live && curStation.docks != null && <> · {curStation.docks === 0 ? <b>full right now</b> : plural(curStation.docks, 'open dock')}</>}
          </div>
          {curStation && p.live && curStation.docks != null && curStation.docks <= 1 && (
            <div className="nwarn">
              {curStation.docks === 0
                ? (() => { const pk = parkNear(curStation); return <><b>Full right now.</b> {pk ? <>Park at <b>{pk.x.name}</b> ({fmtDist(pk.d)} away), walk over, and undock a bike here. That counts.</> : <>You can&apos;t dock here right now.</>}</>; })()
                : <><b>Only 1 open spot left.</b> It might be gone when you arrive.</>}
              <button type="button" onClick={() => p.onSwap(cur.id)} disabled={p.planning}>Swap for a nearby dock instead</button>
            </div>
          )}
          <div className="acts">
            <a href={gmaps(p.me ?? curFrom, cur)} target="_blank" rel="noopener noreferrer">Navigate ↗</a>
            <button type="button" onClick={() => p.onToggleDone(cur.id)}>Got it ✓</button>
          </div>
          <div className="ridectl">
            <button type="button" className="navgo" onClick={p.onNav}>➤ Navigate in app <span>turn-by-turn + voice, all stops</span></button>
          </div>
          <div className="ridectl">
            {!p.tracking
              ? <button type="button" onClick={p.onStartRide}>▶ Ride mode <span>GPS check-in, no voice</span></button>
              : <>
                  {!p.follow && <button type="button" onClick={p.onFollow}>◎ Follow me</button>}
                  <button type="button" onClick={p.onStopRide}>■ Stop ride mode</button>
                </>}
          </div>
          <div className="bar"><i style={{ width: `${(plan.done.length / plan.stops.length) * 100}%` }} /></div>
        </div>
      )}
      {plan && curIdx === -1 && plan.stops.length > 0 && (
        <div className="next">
          <div className="eyebrow">Loop complete</div>
          <div className="nm">{plural(plan.stops.length, 'new dock')} in the bag 🎉</div>
          <div className="acts"><button type="button" onClick={p.onReplanFromMe} style={{ gridColumn: '1/-1' }}>Next loop from here</button></div>
        </div>
      )}

      <div className="field">
        <label className="lab" htmlFor="startInput">Start from</label>
        <div className="searchwrap">
          <input id="startInput" placeholder="Search a dock, an address, or tap the map" autoComplete="off" enterKeyHint="search" spellCheck={false}
            value={q ?? p.start?.label ?? ''} onFocus={(e) => { setQ(''); e.currentTarget.select(); }} onBlur={() => setTimeout(() => setQ(null), 150)}
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, all - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              else if (e.key === 'Enter' && hi < all) { e.preventDefault(); if (hi < nDock) pick(sugg[hi]); else pickPlace(places[hi - nDock]); (e.target as HTMLInputElement).blur(); }
              else if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            }}
            role="combobox" aria-expanded={all > 0} aria-controls="sugg" aria-autocomplete="list" />
          <button type="button" className="chipbtn" onClick={p.onLocate}>◎ Me</button>
          {all > 0 && (
            <ul className="sugg" id="sugg" role="listbox">
              {sugg.map((s, i) => (
                <li key={s.id} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
                  <span>🚲 {s.name}</span><small>{areaName(s.hood) ?? ''}</small>
                </li>
              ))}
              {places.map((pl, i) => (
                <li key={`${pl.lat},${pl.lon}`} role="option" aria-selected={nDock + i === hi} onMouseDown={(e) => { e.preventDefault(); pickPlace(pl); }}>
                  <span>📍 {pl.label}</span><small>{pl.sub}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
        {p.live && (
          <div className="bikebtns">
            <button type="button" onClick={() => p.onBike('ebike')}>⚡ Nearest e-bike</button>
            <button type="button" onClick={() => p.onBike('classic')}>🚲 Nearest classic</button>
          </div>
        )}
        <div className="startinfo">
          {startDock ? (p.live && startDock.bikes != null ? `${plural(startDock.bikes, 'bike')} here now (${startDock.ebikes} e-bikes)` : areaName(startDock.hood) ?? '') : p.start?.label === 'My location' ? 'Starting from where you are' : ''}
        </div>
      </div>

      <div className="seg3" role="group" aria-label="Plan by">
        <button type="button" aria-pressed={(prefs.by ?? 'stops') === 'stops'} onClick={() => p.onPrefs({ by: 'stops' })}>Number of docks</button>
        <button type="button" aria-pressed={prefs.by === 'time'} onClick={() => p.onPrefs({ by: 'time' })}>Time I have</button>
      </div>
      <div className="field two-col">
        {prefs.by === 'time' ? (
          <div>
            <label className="lab" htmlFor="mins">Minutes</label>
            <div className="stepper">
              <button type="button" aria-label="Less time" onClick={() => p.onPrefs({ minutes: clamp((prefs.minutes ?? 45) - 5, 10, 600) })}>−</button>
              <input id="mins" type="number" inputMode="numeric" min={10} max={600} step={5} value={prefs.minutes ?? 45}
                onChange={(e) => p.onPrefs({ minutes: clamp(Math.round(+e.target.value || 10), 10, 600) })} />
              <button type="button" aria-label="More time" onClick={() => p.onPrefs({ minutes: clamp((prefs.minutes ?? 45) + 5, 10, 600) })}>+</button>
            </div>
          </div>
        ) : (
          <div>
            <label className="lab" htmlFor="nStops">New docks</label>
            <div className="stepper">
              <button type="button" aria-label="Fewer stops" onClick={() => p.onPrefs({ n: clamp(prefs.n - 1, 1, 100) })}>−</button>
              <input id="nStops" type="number" inputMode="numeric" min={1} max={100} value={prefs.n}
                onChange={(e) => p.onPrefs({ n: clamp(Math.round(+e.target.value || 1), 1, 100) })} />
              <button type="button" aria-label="More stops" onClick={() => p.onPrefs({ n: clamp(prefs.n + 1, 1, 100) })}>+</button>
            </div>
          </div>
        )}
        <div>
          <label className="lab" htmlFor="endMode">Finish</label>
          <select id="endMode" value={prefs.end} onChange={(e) => p.onPrefs({ end: e.target.value as Prefs['end'] })}>
            <option value="open">At last dock</option><option value="loop">Back at start</option>
            <option value="subway">Near a train</option><option value="home">Near home</option>
          </select>
        </div>
      </div>
      {prefs.end === 'home' && (
        <div className="homerow">
          {prefs.home ? <span>Home: <b>{prefs.home.label}</b></span> : <span className="mute">Set where home is first</span>}
          <AddressSearch id="homeAddr" placeholder="Type your home address" onPick={(h) => p.onSetHome(h)} />
          <button type="button" disabled={!p.start} onClick={() => p.start && p.onSetHome({ ...p.start, label: p.start.label === 'My location' ? 'Where I was' : p.start.label })}>Use my start</button>
          <button type="button" disabled={!p.me} onClick={() => p.me && p.onSetHome({ ...p.me, label: 'My location' })}>Use where I am</button>
        </div>
      )}
      <div className="field">
        <label className="lab" htmlFor="areaSel">Where</label>
        <select id="areaSel" value={prefs.area} onChange={(e) => p.onPrefs({ area: e.target.value })}>
          <option value="">Anywhere near my start</option>
          {(p.newLeft > 0 || prefs.area === '__new') && <option value="__new">✨ New docks only ({p.newLeft} left)</option>}
          {sortedAreas.map((a) => <option key={a.area.id} value={a.area.id}>{a.area.name}, {a.area.boro} ({a.total - a.done} left)</option>)}
        </select>
      </div>
      <div className="field">
        <span className="lab">Route style</span>
        <div className="seg2" role="group" aria-label="Route style">
          <button type="button" aria-pressed={(prefs.style ?? 'cluster') === 'cluster'} onClick={() => p.onPrefs({ style: 'cluster' })}><b>Clear the cluster</b><span>Most docks per minute, nothing skipped on the way</span></button>
          <button type="button" aria-pressed={prefs.style === 'nearest'} onClick={() => p.onPrefs({ style: 'nearest' })}><b>Closest first</b><span>Every dock around your start, in all directions</span></button>
        </div>
      </div>
      <div className="field">
        <label className="switch">
          <input type="checkbox" checked={!prefs.skipFull} onChange={(e) => p.onPrefs({ skipFull: !e.target.checked })} />
          <span className="sw" aria-hidden="true" />
          <span><b>Include full docks</b><br /><span className="mute">{prefs.skipFull ? 'Off: only docks with room to park' : 'On: for a full dock, park nearby and undock a bike there. Starting a ride counts too.'}</span></span>
        </label>
        {prefs.skipFull && (
          <div className="inline">
            <label className="lab" htmlFor="minDocks">Need at least</label>
            <select id="minDocks" value={prefs.minDocks ?? 2} onChange={(e) => p.onPrefs({ minDocks: +e.target.value })}>
              <option value={1}>1 open spot</option><option value={2}>2 open spots (safer)</option><option value={3}>3 open spots (safest)</option>
            </select>
          </div>
        )}
      </div>
      <details className="field opts">
        <summary>Options</summary>
        <label className="chk"><input type="checkbox" checked={prefs.nj} onChange={(e) => p.onPrefs({ nj: e.target.checked })} /> Include Jersey City &amp; Hoboken</label>
        <label className="chk"><input type="checkbox" checked={prefs.ebike} onChange={(e) => p.onPrefs({ ebike: e.target.checked })} /> Show e-bike cost</label>
        <label className="lab" htmlFor="rate">Your e-bike rate ($/min)</label>
        <input id="rate" type="number" step="0.01" min="0" inputMode="decimal" value={prefs.rate} onChange={(e) => p.onPrefs({ rate: Math.max(0, +e.target.value || 0) })} />
      </details>
      <button type="button" className="pri big" onClick={p.onPlan} disabled={p.planning}>
        {p.planning ? <><span className="spin" />Finding the fastest route…</> : plan ? 'Plan a new route' : 'Plan my route'}
      </button>

      {plan && (
        <>
          <div className="sum">
            <div className="kpis">
              <div><b>{plan.stops.length}</b><span>new docks</span></div>
              <div><b>{mi(dist).toFixed(1)}</b><span>miles</span></div>
              <div><b>{Math.round((rideSec + plan.stops.length * 60) / 60)}</b><span>minutes</span></div>
            </div>
            <p className="how">
              {plan.budgetSec ? <>Fits your <b>{Math.round(plan.budgetSec / 60)} min</b>. </> : null}{plan.loop ? 'Loop from ' : 'From '}<b>{plan.start.label}</b>{plan.finish ? <>, ending {plan.finish.why === 'home' ? 'near home' : 'by a train'} at <b>{plan.finish.name}</b></> : null}{plan.endsNear ? <>, ending {plan.endsNear.why === 'home' ? 'by home' : 'by a train'} ({plan.endsNear.note})</> : null}{plan.area && areaName(plan.area) ? <> in <b>{areaName(plan.area)}</b></> : null}. {fmtDur(rideSec)} riding (about <b>{(rideSec / 60 / Math.max(1, plan.stops.length)).toFixed(1)} min per new dock</b>) plus a minute at each dock.{' '}
              Classic bike <b>$0</b>, because each leg is its own ride under 45 minutes.{prefs.ebike && prefs.rate > 0 && <> E-bike every leg about <b>${cost.toFixed(2)}</b>.</>}
            </p>
            {plan.approx && <div className="warn">The bike-routing server didn&apos;t answer, so stops are ordered by straight-line distance. Navigate still gives real directions.</div>}
            <div className="acts2">
              {(() => { const links = tripLinks(plan); return links.length <= 4
                ? links.map((u, i) => <a key={u} href={u} target="_blank" rel="noopener noreferrer">Whole trip{links.length > 1 ? ` ${i + 1}/${links.length}` : ''} ↗</a>)
                : <details className="parts"><summary>Whole trip in Google Maps ({links.length} parts)</summary><div>{links.map((u, i) => <a key={u} href={u} target="_blank" rel="noopener noreferrer">Part {i + 1} ↗</a>)}</div></details>; })()}
              <button type="button" onClick={p.onReplanFromMe}>Re-plan from me</button>
              <button type="button" onClick={p.onClear}>Clear</button>
            </div>
            <p className="how">At each stop, dock until the light turns green. That ends the ride, so the dock counts. Then undock and keep going.</p>
          </div>

          {plan.stops.map((stop, i) => {
            const l = plan.legs[i], s = byId.get(stop.id), isDone = done.has(stop.id), from = i === 0 ? plan.start : plan.stops[i - 1];
            const steps = tidySteps(l.steps);
            return (
              <article key={stop.id} className={`leg${isDone ? ' done' : ''}${i === curIdx ? ' cur' : ''}`}>
                <header onClick={() => p.onFocusStop(stop)}>
                  <span className="num">{isDone ? '✓' : i + 1}</span>
                  <span className="nm">{stop.name}</span>
                  <span className="meta">{plan.approx ? '~' : ''}{fmtDist(l.dist)}<br />{plan.approx ? '~' : ''}{fmtDur(l.dur)}</span>
                </header>
                <div className="chips">
                  {s && p.live && s.docks != null && <>
                    <span className={`chip ${s.docks <= 1 ? 'bad' : s.docks <= 3 ? 'warnc' : 'ok'}`}>{s.docks === 0 ? 'Full right now' : s.docks === 1 ? 'Only 1 spot left' : plural(s.docks, 'open dock')}</span>
                    <span className="chip">{plural(s.ebikes ?? 0, 'e-bike')}</span>
                  </>}
                  {s && p.live && s.docks === 0 && !isDone && (() => { const pk = parkNear(s); return pk ? <span className="chip warnc">Park at {pk.x.name} ({fmtDist(pk.d)}), undock here</span> : null; })()}
                  {l.steps.some((x) => x.walk) && <span className="chip">Walk the bike a bit</span>}
                  {l.ferry && <span className="chip bad">⛴ Uses a ferry. Re-plan or take a bridge.</span>}
                  {prefs.ebike && prefs.rate > 0 && <span className="chip">≈${legCost(l.dur).toFixed(2)} e-bike</span>}
                </div>
                {steps.length > 0 && (
                  <details open={i === curIdx}>
                    <summary>Turn-by-turn ({steps.length})</summary>
                    <ol>
                      {steps.map((x, k) => {
                        const ins = instruction(x, stop.name);
                        return <li key={k}>{ins.text}{ins.street && <> <b>{ins.street}</b></>}{x.t !== 'arrive' && x.d > 0 && <small> · {fmtDist(x.d)}</small>}</li>;
                      })}
                    </ol>
                  </details>
                )}
                <div className="lacts">
                  {!isDone && s && p.live && s.docks != null && s.docks <= 1 && <button type="button" onClick={() => p.onSwap(stop.id)} disabled={p.planning}>Swap</button>}
                  <a href={gmaps(from, stop)} target="_blank" rel="noopener noreferrer">Navigate ↗</a>
                  <button type="button" className={isDone ? '' : 'gotit'} onClick={() => p.onToggleDone(stop.id)}>{isDone ? 'Undo' : 'Got it ✓'}</button>
                </div>
              </article>
            );
          })}
          {plan.finish && (() => { const l = plan.legs[plan.legs.length - 1], last = plan.stops[plan.stops.length - 1] ?? plan.start; return (
            <article className="leg finish">
              <header onClick={() => p.onFocusStop(plan.finish!)}><span className="num">{plan.finish.why === 'home' ? '⌂' : 'Ⓜ'}</span><span className="nm">Drop the bike at {plan.finish.name}<br /><small className="mute">{plan.finish.note}</small></span>
                <span className="meta">{l ? <>{fmtDist(l.dist)}<br />{fmtDur(l.dur)}</> : null}</span></header>
              <div className="lacts"><a href={gmaps(last, plan.finish)} target="_blank" rel="noopener noreferrer">Navigate ↗</a></div>
            </article>
          ); })()}
          {plan.loop && (
            <article className="leg">
              <header><span className="num">⟲</span><span className="nm">Back to {plan.start.label}</span>
                <span className="meta">{fmtDist(plan.legs[plan.legs.length - 1].dist)}<br />{fmtDur(plan.legs[plan.legs.length - 1].dur)}</span></header>
              <div className="lacts"><a href={gmaps(plan.stops[plan.stops.length - 1], plan.start)} target="_blank" rel="noopener noreferrer">Navigate ↗</a></div>
            </article>
          )}
        </>
      )}
    </div>
  );
}
