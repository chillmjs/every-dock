'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { haversine } from '@/lib/geo';
import { fmtDist } from '@/lib/format';
import { arrow, locate, navRoute, remainingLine, sayDist, speak, stepText, type Fix, type NavRoute } from '@/lib/nav';
import type { LatLon, Plan } from '@/lib/types';

interface Props {
  plan: Plan;
  me: LatLon | null;
  muted: boolean;
  sim: boolean; // drive along the route by itself (demo / testing)
  onMute: () => void;
  onDone: (stopId: string) => void;
  onExit: () => void;
  onLine: (line: [number, number][] | null) => void;
  onSimPos: (p: LatLon, heading: number) => void;
  onOverview: () => void;
}

const ARRIVE_M = 30, OFF_M = 40, REROUTE_GAP = 12000;

export default function NavView(p: Props) {
  const { plan } = p;
  const targets = useMemo(() => {
    const t = plan.stops.filter((s) => !plan.done.includes(s.id)).map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon }));
    if (plan.finish) t.push({ id: '__finish', name: plan.finish.name, lat: plan.finish.lat, lon: plan.finish.lon });
    else if (plan.loop) t.push({ id: '__start', name: plan.start.label, lat: plan.start.lat, lon: plan.start.lon });
    return t;
  }, [plan]);
  const tKey = targets.map((t) => t.id).join(',');

  const [route, setRoute] = useState<NavRoute | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [err, setErr] = useState('');
  const [arrived, setArrived] = useState<string>('');
  const from = useRef(0), offCount = useRef(0), lastRoute = useRef(0), said = useRef(new Set<string>()), routing = useRef(false);
  const mutedRef = useRef(p.muted); mutedRef.current = p.muted;
  const say = useCallback((t: string) => { if (!mutedRef.current) speak(t); }, []);
  const meRef = useRef(p.me); meRef.current = p.me;
  const startPt = useRef<LatLon>(p.me ?? plan.start);

  /* (re)route from where you are now */
  const reroute = useCallback(async (why?: string) => {
    if (routing.current || !targets.length) return;
    routing.current = true; lastRoute.current = Date.now();
    try {
      const r = await navRoute(meRef.current ?? startPt.current, targets, plan.via);
      setRoute(r); setErr(''); from.current = 0; offCount.current = 0; said.current = new Set();
      if (why) say(why);
    } catch { setErr("Can't reach the routing server. Retrying…"); }
    finally { routing.current = false; }
  }, [targets, say]);

  // New route whenever the list of stops left changes (a stop ticked off, a swap).
  useEffect(() => { setArrived(''); reroute(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tKey]);
  useEffect(() => { if (!err) return; const t = setTimeout(() => reroute(), 5000); return () => clearTimeout(t); }, [err, reroute]);

  /* keep the screen on while navigating */
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const get = async () => { try { lock = await (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; } catch { /* not supported */ } };
    get();
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, []);

  /* simulated ride: 5 m/s along the route */
  useEffect(() => {
    if (!p.sim || !route) return;
    const g = route.geom; let i = 0, f = 0;
    const tm = window.setInterval(() => {
      let move = 5 * 1; // metres per tick
      while (move > 0 && i < g.length - 1) {
        const a = { lat: g[i][0], lon: g[i][1] }, b = { lat: g[i + 1][0], lon: g[i + 1][1] }, L = haversine(a, b) || 0.01, left = L * (1 - f);
        if (move < left) { f += move / L; move = 0; } else { move -= left; i++; f = 0; }
      }
      if (i >= g.length - 1) { window.clearInterval(tm); return; }
      const a = g[i], b = g[i + 1];
      const pt = { lat: a[0] + (b[0] - a[0]) * f, lon: a[1] + (b[1] - a[1]) * f };
      const hd = (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180), b[0] - a[0]) * 180) / Math.PI;
      p.onSimPos(pt, (hd + 360) % 360);
    }, 1000);
    return () => window.clearInterval(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.sim, route]);

  /* every GPS fix: snap to the route, speak, detect arrival / wrong turns */
  useEffect(() => {
    if (!route || !p.me) return;
    const target = targets[0];
    if (target && haversine(p.me, target) < ARRIVE_M && arrived !== target.id) {
      setArrived(target.id);
      try { navigator.vibrate?.([80, 60, 80]); } catch { /* no vibration */ }
      if (target.id === '__finish' || target.id === '__start') say(`You've arrived at ${target.name}. Nice ride.`);
      else say(`You've arrived at ${target.name}. Dock the bike until the light turns green, then tap Got it.`);
    }
    const f = locate(route, p.me, from.current);
    if (!f) return;
    if (f.off > OFF_M) {
      offCount.current++;
      if (offCount.current >= 3 && Date.now() - lastRoute.current > REROUTE_GAP && !arrived) reroute('Rerouting.');
    } else offCount.current = 0;
    from.current = f.step;
    setFix(f);
    p.onLine(remainingLine(route, f));
    const next = route.steps[f.step + 1];
    if (next && f.off <= OFF_M) {
      const dest = targets[next.leg]?.name ?? '';
      const txt = stepText(next, dest).full;
      const k = f.step + 1;
      if (f.leftInStep <= 45 && !said.current.has(`${k}n`)) { said.current.add(`${k}n`); said.current.add(`${k}f`); if (next.t !== 'arrive') say(txt); }
      else if (f.leftInStep > 45 && f.leftInStep <= 220 && !said.current.has(`${k}f`)) { said.current.add(`${k}f`); say(`In ${sayDist(f.leftInStep)}, ${txt.charAt(0).toLowerCase()}${txt.slice(1)}`); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.me, route]);
  useEffect(() => () => p.onLine(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const target = targets[0];
  const cur = route && fix ? route.steps[fix.step] : null;
  const next = route && fix ? route.steps[fix.step + 1] : route?.steps[1];
  const after = route && fix ? route.steps[fix.step + 2] : null;
  const toTurn = fix ? fix.leftInStep : next ? 0 : 0;
  const leg = cur?.leg ?? 0;
  const legLeft = route && fix ? fix.leftInStep + route.steps.slice(fix.step + 1).filter((s) => s.leg === leg).reduce((a, s) => a + s.d, 0) : 0;
  const legSec = route && fix && cur ? (cur.d ? (fix.leftInStep / cur.d) * cur.dur : 0) + route.steps.slice(fix.step + 1).filter((s) => s.leg === leg).reduce((a, s) => a + s.dur, 0) : 0;
  const isEnd = target?.id === '__finish' || target?.id === '__start';
  const docksLeft = targets.filter((t) => !t.id.startsWith('__')).length;
  const nextTxt = next ? stepText(next, targets[next.leg]?.name ?? '') : null;

  return (
    <div className="nav">
      <div className={`navtop${p.me && fix && fix.off > OFF_M ? ' off' : ''}`}>
        {!route ? <div className="navmsg">{err || 'Getting your route…'}</div>
          : !p.me ? <div className="navmsg">Waiting for GPS…</div>
          : arrived && arrived === target?.id ? <div className="navmsg big">📍 You&apos;re at {target.name}</div>
          : nextTxt && next ? (
            <>
              <div className="navarrow" aria-hidden>{arrow(next.t, next.m)}</div>
              <div className="navins">
                <div className="navdist">{fmtDist(toTurn)}</div>
                <div className="navtxt">{nextTxt.text}{nextTxt.street && <> <b>{nextTxt.street}</b></>}</div>
                {after && after.d < 120 && next.t !== 'arrive' && <div className="navthen">{after.t === 'arrive' ? `Then arrive at ${targets[after.leg]?.name ?? 'the dock'}` : <>Then {arrow(after.t, after.m)} {stepText(after, '').street ?? stepText(after, '').text}</>}</div>}
                {next.walk && <div className="navthen">Walk the bike here</div>}
              </div>
            </>
          ) : <div className="navmsg">Follow the route</div>}
        {p.me && fix && fix.off > OFF_M && <div className="navoff">Off route · rerouting</div>}
      </div>

      {arrived && arrived === target?.id && (
        <div className="navarrive">
          {isEnd ? <>
            <b>You made it 🎉</b><span>Dock the bike at {target.name}{plan.finish ? `. ${plan.finish.note}.` : '.'}</span>
            <button type="button" className="pri" onClick={p.onExit}>Finish ride</button>
          </> : <>
            <b>{target.name}</b><span>Dock until the light turns green. That ends the ride and the dock counts. Then undock and keep going.</span>
            <button type="button" className="pri" onClick={() => p.onDone(target.id)}>Got it ✓ · next stop</button>
          </>}
        </div>
      )}

      <div className="navbot">
        <div className="navnext">
          <small>{isEnd ? (plan.finish ? 'Drop-off' : 'Back to start') : `Next dock · ${docksLeft} left`}</small>
          <b>{target?.name ?? 'Done'}</b>
          <span>{route && fix ? `${fmtDist(legLeft)} · ${Math.max(1, Math.round(legSec / 60))} min` : ' '}</span>
        </div>
        <button type="button" aria-pressed={!p.muted} aria-label={p.muted ? 'Turn voice on' : 'Turn voice off'} onClick={p.onMute}>{p.muted ? 'Voice off' : 'Voice on'}</button>
        <button type="button" aria-label="Show the whole route" onClick={p.onOverview}>Overview</button>
        {target && !isEnd && arrived !== target.id && <button type="button" aria-label="Mark this dock done" onClick={() => p.onDone(target.id)}>Got it ✓</button>}
        <button type="button" className="navend" onClick={p.onExit}>End</button>
      </div>
    </div>
  );
}
