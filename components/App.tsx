'use client';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sheet, { type SheetState } from './Sheet';
import Hud from './Hud';
import DockCard from './DockCard';
import RidePanel from './RidePanel';
import AreasPanel from './AreasPanel';
import StatsPanel from './StatsPanel';
import SyncPanel from './SyncPanel';
import NavView from './NavView';
import type { MapApi } from './MapView';
import { areaProgress, assignAreas, loadAreas, loadStations } from '@/lib/stations';
import { buildVisited } from '@/lib/visited';
import { computeStats, type BakedStats } from '@/lib/stats';
import { landOf, planRoute, routeFor, type FinishTarget } from '@/lib/planner';
import { planCampaign } from '@/lib/campaign';
import { docksNear, docksNearSubway, lines, loadSubway, walkMin } from '@/lib/subway';
import { drawCard } from '@/lib/shareCard';
import { findClusters } from '@/lib/clusters';
import { CB_ORIGIN, isPayload, mergeRides } from '@/lib/sync';
import { usePersisted } from '@/lib/storage';
import { useTheme } from '@/lib/theme';
import { clamp, dayNY, norm } from '@/lib/format';
import { haversine } from '@/lib/geo';
import { DEFAULT_PREFS, type Area, type Campaign, type LatLon, type Plan, type Prefs, type Ride, type StartPoint, type Station, type Subway } from '@/lib/types';

const MapView = dynamic(() => import('./MapView'), { ssr: false, loading: () => <div id="map" /> });

type Tab = 'plan' | 'areas' | 'stats' | 'sync';

export default function App() {
  /* data */
  const [stations, setStations] = useState<Station[]>([]);
  const [live, setLive] = useState(false);
  const [areas, setAreas] = useState<Area[]>([]);
  const [baked, setBaked] = useState<Record<string, string>>({});
  const [bakedStats, setBakedStats] = useState<BakedStats | null>(null);
  /* persisted */
  const [rides, setRides] = usePersisted<Ride[]>('rides', []);
  const [manual, setManual] = usePersisted<Record<string, string>>('manual', {});
  const [plan, setPlan] = usePersisted<Plan | null>('plan', null);
  const [start, setStart] = usePersisted<StartPoint | null>('start', null);
  const [prefs, setPrefs] = usePersisted<Prefs>('prefs', DEFAULT_PREFS);
  const [syncedAt, setSyncedAt] = usePersisted<number>('syncedAt', 0);
  const [campaign, setCampaign] = usePersisted<Campaign | null>('campaign', null);
  const [online, setOnline] = useState(true);
  const [subway, setSubway] = useState<Subway[]>([]);
  const [share, setShare] = useState<{ url: string; blob: Blob } | null>(null);
  const [seen, setSeen, seenLoaded] = usePersisted<Record<string, string>>('seen', {}); // dock key -> first seen (YYYY-MM-DD, '0' = baseline)
  /* ui */
  const [me, setMe] = useState<LatLon | null>(null);
  const [tab, setTab] = useState<Tab>('plan');
  const [sheet, setSheet] = useState<SheetState>('half');
  const [mode, setMode] = useState<'dots' | 'areas'>('dots');
  const [selArea, setSelArea] = useState('');
  const [selDock, setSelDock] = useState<Station | null>(null);
  const [planning, setPlanning] = useState(false);
  const [tracking, setTracking] = useState(false);
  const [follow, setFollow] = useState(true);
  const [arrivedId, setArrivedId] = useState('');
  const [navOn, setNavOn] = useState(false);
  const [navLine, setNavLine] = useState<[number, number][] | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [muted, setMuted] = usePersisted<boolean>('navMuted', false);
  const [sim, setSim] = useState(false);
  const navRef = useRef(false); navRef.current = navOn;
  const watchId = useRef<number | null>(null);
  const followRef = useRef(follow); followRef.current = follow;
  const [toastMsg, setToastMsg] = useState('');
  const api = useRef<MapApi | null>(null);
  const theme = useTheme();
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const toastT = useRef<number | undefined>(undefined);
  const toast = useCallback((t: string) => { setToastMsg(t); window.clearTimeout(toastT.current); toastT.current = window.setTimeout(() => setToastMsg(''), 2800); }, []);

  /* load */
  useEffect(() => {
    let alive = true;
    (async () => {
      const [st, ar, vis, bs] = await Promise.all([
        loadStations(), loadAreas().catch(() => [] as Area[]),
        fetch('/data/visited.json').then((r) => r.json()).catch(() => ({ visited: {} })),
        fetch('/data/stats.json').then((r) => r.json()).catch(() => null),
      ]);
      if (!alive) return;
      assignAreas(st.stations, ar);
      setStations(st.stations); setLive(st.live); setAreas(ar); setBaked(vis.visited ?? {}); setBakedStats(bs);
      if (!st.live) toast("Live dock data is down, so this is using a saved list");
      else if (st.stale && st.updated) toast(`Offline: dock status from ${Math.max(1, Math.round((Date.now() / 1000 - st.updated) / 60))} min ago`);
    })();
    return () => { alive = false; };
  }, [toast]);

  /* keep live dock status fresh while the app is open */
  const refreshLive = useCallback(async () => {
    if (!live) return;
    try {
      const st = await loadStations();
      if (!st.live) return;
      setStations((prev) => {
        const hood = new Map(prev.map((s) => [s.id, s.hood]));
        const missing = st.stations.filter((s) => !hood.has(s.id));
        if (missing.length) assignAreas(missing, areas);
        return st.stations.map((s) => ({ ...s, hood: hood.get(s.id) ?? s.hood }));
      });
    } catch { /* keep last known */ }
  }, [live, areas]);
  const refreshLiveRef = useRef(refreshLive); refreshLiveRef.current = refreshLive;
  const riding = !!plan && plan.done.length < plan.stops.length;
  useEffect(() => { // every 30s mid-ride, every minute otherwise
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') refreshLive(); }, riding ? 30000 : 60000);
    return () => window.clearInterval(t);
  }, [refreshLive, riding]);

  /* derived */
  const visited = useMemo(() => buildVisited(baked, rides, manual), [baked, rides, manual]);
  const progress = useMemo(() => areaProgress(stations, areas, visited), [stations, areas, visited]);
  const areaPct = useMemo(() => new Map(progress.map((p) => [p.area.id, p.done / p.total])), [progress]);
  const doneCount = useMemo(() => stations.filter((s) => visited[s.key]).length, [stations, visited]);
  const stats = useMemo(() => computeStats(rides, stations) ?? (bakedStats ? { ...bakedStats, synced: false } : null), [rides, stations, bakedStats]);

  /* new-dock alerts: remember every dock we've seen; anything that shows up later is new */
  const seenDone = useRef(false);
  useEffect(() => {
    if (!seenLoaded || !live || !stations.length) return;
    (async () => {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
      let base: Set<string> | null = null;
      if (!Object.keys(seen).length) {
        const rows: [string, number, number, string][] = await fetch('/data/docks-fallback.json').then((r) => r.json()).catch(() => []);
        base = new Set(rows.map((r) => norm(r[0])));
      }
      const add: Record<string, string> = {};
      for (const s of stations) if (!(s.key in seen)) add[s.key] = base ? (base.has(s.key) ? '0' : today) : today;
      const fresh = Object.keys(add).filter((k) => add[k] !== '0' && !visited[k]);
      if (Object.keys(add).length) setSeen((prev) => ({ ...add, ...prev }));
      if (fresh.length && !seenDone.current) toast(fresh.length === 1 ? `New dock: ${stations.find((s) => s.key === fresh[0])?.name}` : `${fresh.length} new docks opened. Plan → Where → New docks`);
      seenDone.current = true;
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seenLoaded, live, stations]);
  const newKeys = useMemo(() => {
    const cut = Date.now() - 60 * 864e5, out = new Set<string>();
    for (const s of stations) { const d = seen[s.key]; if (d && d !== '0' && Date.parse(d) >= cut) out.add(s.key); }
    return out;
  }, [stations, seen]);
  const newLeft = useMemo(() => stations.filter((s) => newKeys.has(s.key) && !visited[s.key]).length, [stations, newKeys, visited]);

  /* map insets so routes aren't hidden under the sheet */
  const isDesk = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches;
  const bottomInset = useCallback(() => (navRef.current ? 0 : isDesk() ? 0 : sheetRef.current === 'peek' ? 140 : sheetRef.current === 'half' ? window.innerHeight * 0.52 : window.innerHeight * 0.85), []);
  const leftInset = useCallback(() => (isDesk() && !navRef.current ? 420 : 0), []);
  useEffect(() => { document.documentElement.classList.toggle('navmode', navOn); setTimeout(() => api.current?.resize(), 50); }, [navOn]);

  /* first view */
  const framed = useRef(false);
  useEffect(() => {
    if (framed.current || !api.current || !stations.length) return;
    framed.current = true;
    const a = api.current;
    window.setTimeout(() => { // let the sheet and map settle first
      a.resize();
      if (plan) a.fit([plan.start, ...plan.stops]);
      else if (start) a.fly(start, 14);
      else a.fit(stations.filter((s) => s.r === 'N'));
    }, 350);
  }, [stations, plan, start]);

  /* actions */
  const locate = useCallback((then?: (p: LatLon) => void) => {
    if (!navigator.geolocation) { toast('Location is not available on this device'); return; }
    toast('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setMe(p);
        if (haversine(p, { lat: 40.74, lon: -73.95 }) > 60000) { toast('You look far from NYC, so the map stays on the city'); return; }
        setStart({ ...p, label: 'My location' });
        api.current?.fly(p, 15);
        then?.(p);
      },
      (err) => toast(err.code === 1 ? 'Location is blocked. Allow it in your browser settings.' : "Couldn't get your location"),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }, [setStart, toast]);

  const eligible = useCallback((s: Station, p: Prefs) => {
    if (visited[s.key]) return false;
    if (live && (!s.installed || !s.returning)) return false;
    if (!p.nj && s.r !== 'N' && !p.area.startsWith('NJ|') && p.area !== '__new') return false;
    if (p.skipFull && live && (s.docks ?? 0) < (p.minDocks ?? 2)) return false;
    if (p.area === '__new') return newKeys.has(s.key);
    if (p.area && s.hood !== p.area) return false;
    return true;
  }, [visited, live, newKeys]);

  const doPlan = useCallback(async (from?: StartPoint, override?: Partial<Prefs>) => {
    const p = { ...prefs, ...override };
    const st = from ?? start;
    if (!st) { toast('Pick a start: search a dock, tap the map, or use your location'); setTab('plan'); setSheet('half'); return; }
    setPlanning(true);
    try {
      await refreshLive();
      const pool = stations.filter((s) => s.id !== st.sid && eligible(s, p)); // undocking at the start already counts
      if (!pool.length) { toast(p.area === '__new' ? 'No new docks left to visit' : p.area ? 'Every dock in that area is done already 🎉' : 'No unvisited docks match your options'); return; }
      const byTime = p.by === 'time';
      const near = stations.reduce((b, s) => (haversine(st, s) < haversine(st, b) ? s : b), stations[0]);
      let finishAt: FinishTarget | undefined;
      if (p.end === 'home') {
        if (!p.home) { toast('Set your home first: Finish → Near home → Set home'); return; }
        const home = p.home;
        finishAt = { why: 'home', docks: docksNear(stations, home), note: (d) => `${walkMin(haversine(d, home))} min walk home` };
      } else if (p.end === 'subway') {
        try {
          const sub = docksNearSubway(stations, await loadSubway());
          const tag = new Map(sub.map((x) => [x.s.id, x]));
          finishAt = { why: 'subway', docks: sub.map((x) => x.s), note: (d) => { const x = tag.get(d.id); return x ? `${walkMin(x.d)} min walk to ${x.stop[0]}${x.stop[1] ? ` (${lines(x.stop[1])})` : ''}` : 'near a train'; } };
        } catch { toast("Couldn't load train stations, so it ends at the last dock"); }
      }
      const next = await planRoute({ start: st, pool, n: clamp(p.n, 1, 100), loop: p.end === 'loop', area: p.area, strategy: p.style === 'nearest' ? 'sweep' : 'cluster', budgetSec: byTime ? clamp(p.minutes ?? 45, 10, 600) * 60 : undefined, finishAt, startLand: near ? landOf(near) : undefined, onProgress: (d, t) => toast(`Getting real bike times… ${d} of ${t}`) });
      setPlan(next); setTab('plan'); setSheet('half'); setSelDock(null);
      requestAnimationFrame(() => api.current?.fit([next.start, ...next.stops, ...(next.finish ? [next.finish] : [])]));
      if (next.endsNear) toast(`Your last dock is already ${next.endsNear.why === 'home' ? 'by home' : 'by a train'}: ${next.endsNear.note}`);
      else if (byTime) toast(next.stops.length ? `${next.stops.length} new docks fit in ${p.minutes ?? 45} min` : 'Nothing fits in that time. Try a longer ride.');
      else if (next.stops.length < p.n) toast(`Only ${next.stops.length} unvisited docks fit those options`);
    } catch (e) {
      toast(`Couldn't plan that route: ${(e as Error).message}`);
    } finally { setPlanning(false); }
  }, [prefs, start, stations, eligible, refreshLive, setPlan, toast]);

  /** Next stop filled up? Swap it for the nearest unvisited dock that has room, then re-route. */
  const swapStop = useCallback(async (stopId: string) => {
    if (!plan) return;
    const i = plan.stops.findIndex((s) => s.id === stopId); if (i < 0) return;
    const old = plan.stops[i];
    const inPlan = new Set(plan.stops.map((s) => s.id));
    const p = { ...prefs, minDocks: Math.max(1, prefs.minDocks ?? 2) };
    const alt = stations.filter((s) => !inPlan.has(s.id) && eligible(s, { ...p, area: '' }))
      .map((s) => ({ s, d: haversine(old, s) })).sort((a, b) => a.d - b.d)[0];
    const stops = plan.stops.slice();
    if (alt && alt.d < 1200) stops.splice(i, 1, { id: alt.s.id, name: alt.s.name, lat: alt.s.lat, lon: alt.s.lon, key: alt.s.key });
    else stops.splice(i, 1);
    setPlanning(true);
    try {
      const r = await routeFor(plan.start, stops, plan.loop, false, plan.finish, plan.via);
      setPlan({ ...plan, stops, legs: r.legs, geom: r.geom, approx: r.approx, done: plan.done.filter((d) => d !== stopId) });
      toast(alt && alt.d < 1200 ? `Swapped in ${alt.s.name} (${Math.round(alt.d * 3.281)} ft away)` : `Skipped ${old.name}`);
    } finally { setPlanning(false); }
  }, [plan, prefs, stations, eligible, setPlan, toast]);

  const toggleDone = useCallback((stopId: string) => {
    if (!plan) return;
    const stop = plan.stops.find((s) => s.id === stopId); if (!stop) return;
    const isDone = plan.done.includes(stopId);
    setPlan({ ...plan, done: isDone ? plan.done.filter((x) => x !== stopId) : [...plan.done, stopId] });
    setManual((m) => { const n = { ...m }; if (isDone) delete n[stop.key]; else n[stop.key] = dayNY(Date.now()); return n; });
    if (!isDone) toast(`Nice. ${stop.name} counts`);
  }, [plan, setPlan, setManual, toast]);

  const toggleManual = useCallback((s: Station) => {
    setManual((m) => { const n = { ...m }; if (n[s.key]) delete n[s.key]; else n[s.key] = dayNY(Date.now()); return n; });
    toast(manual[s.key] ? `Unmarked ${s.name}` : `Marked ${s.name} visited`);
  }, [manual, setManual, toast]);

  const chooseStart = useCallback((s: StartPoint) => { setStart(s); api.current?.fly(s, 15); }, [setStart]);

  const importRides = useCallback((payload: unknown) => {
    if (!isPayload(payload)) { toast("That doesn't look like Every Dock sync data"); return; }
    setRides((have) => {
      const { rides: merged, added } = mergeRides(have, payload.rides);
      toast(added ? `Synced ${added} new ride${added === 1 ? '' : 's'}` : 'Already up to date');
      return merged;
    });
    setSyncedAt(Date.now());
  }, [setRides, setSyncedAt, toast]);

  /* ride mode: live GPS, follow-me map, arrival check-in */
  const stopRide = useCallback(() => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null; setTracking(false);
  }, []);
  const startRide = useCallback(() => {
    if (!navigator.geolocation) { toast('Location is not available on this device'); return; }
    if (watchId.current != null) return;
    setFollow(true); setTracking(true);
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const q = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setMe(q);
        if (pos.coords.heading != null && !Number.isNaN(pos.coords.heading) && (pos.coords.speed ?? 0) > 0.8) setHeading(pos.coords.heading);
        if (followRef.current) api.current?.pan(q);
      },
      (err) => { toast(err.code === 1 ? 'Location is blocked. Allow it to use ride mode.' : 'Lost your location for a moment'); if (err.code === 1) stopRide(); },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 },
    );
    toast('Ride mode on: following you');
  }, [stopRide, toast]);
  useEffect(() => () => { if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current); }, []);
  const curStop = plan ? plan.stops.find((s) => !plan.done.includes(s.id)) : undefined;
  useEffect(() => {
    if (navOn || !tracking || !me || !curStop || arrivedId === curStop.id) return;
    if (haversine(me, curStop) < 40) {
      setArrivedId(curStop.id);
      try { navigator.vibrate?.([80, 60, 80]); } catch { /* not supported */ }
      toast(`You're at ${curStop.name}. Dock it, then tap Got it`);
      if (sheetRef.current === 'peek') setSheet('half');
    }
  }, [navOn, tracking, me, curStop, arrivedId, toast]);

  /* neighborhood campaign: split what's left in an area into a few compact rides */
  const startCampaign = useCallback(async (areaId: string) => {
    const left = stations.filter((s) => s.hood === areaId && !visited[s.key] && (!live || s.installed));
    if (!left.length) { toast('That area is already done 🎉'); return; }
    setPlanning(true);
    try {
      const rides = await planCampaign(left, clamp(prefs.minutes ?? 45, 20, 120) * 60);
      setCampaign({ area: areaId, created: Date.now(), rides });
      const tot = rides.reduce((x, r) => x + r.min, 0);
      toast(`${rides.length} ride${rides.length > 1 ? 's' : ''}, about ${tot >= 90 ? `${(tot / 60).toFixed(1)} h` : `${tot} min`} total`);
    } catch (e) { toast(`Couldn't plan that: ${(e as Error).message}`); } finally { setPlanning(false); }
  }, [stations, visited, live, prefs.minutes, setCampaign, toast]);

  const rideCampaign = useCallback(async (i: number) => {
    if (!campaign) return;
    const byId = new Map(stations.map((s) => [s.id, s]));
    const docks = campaign.rides[i].ids.map((id) => byId.get(id)).filter((s): s is Station => !!s && !visited[s.key]);
    if (!docks.length) { toast('Every dock on that ride is done ✓'); return; }
    const [first, ...rest] = docks;
    const st: StartPoint = { lat: first.lat, lon: first.lon, label: first.name, sid: first.id };
    setPlanning(true);
    try {
      const stops = rest.length ? rest : [first];
      const r = await routeFor(st, stops, false);
      setStart(st);
      const next: Plan = { created: Date.now(), start: st, loop: false, approx: r.approx, area: campaign.area, legs: r.legs, geom: r.geom, done: [],
        stops: stops.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, key: s.key })) };
      setPlan(next); setTab('plan'); setSheet('half');
      requestAnimationFrame(() => api.current?.fit([st, ...stops]));
      toast(rest.length ? `Start by undocking at ${first.name}. That one counts too.` : `Just one left: ${first.name}`);
    } finally { setPlanning(false); }
  }, [campaign, stations, visited, setStart, setPlan, toast]);

  /** Start at the closest dock with the kind of bike you want, preferring one you haven't visited (undocking there counts). */
  const startWithBike = useCallback((kind: 'ebike' | 'classic') => {
    const from = me ?? start;
    if (!from) { locate((p) => { setMe(p); toast('Got you. Tap it again to find a bike.'); }); return; }
    if (!live) { toast('Live bike counts are down right now'); return; }
    const has = (s: Station) => s.installed && (kind === 'ebike' ? (s.ebikes ?? 0) > 0 : (s.bikes ?? 0) - (s.ebikes ?? 0) > 0);
    const best = stations.filter(has).map((s) => ({ s, d: haversine(from, s) - (visited[s.key] ? 0 : 150) })).sort((x, y) => x.d - y.d)[0]?.s;
    if (!best) { toast(`No ${kind === 'ebike' ? 'e-bikes' : 'classic bikes'} nearby right now`); return; }
    chooseStart({ lat: best.lat, lon: best.lon, label: best.name, sid: best.id });
    const n = kind === 'ebike' ? best.ebikes : (best.bikes ?? 0) - (best.ebikes ?? 0);
    toast(`${best.name}: ${n} ${kind === 'ebike' ? 'e-bike' : 'classic'}${n === 1 ? '' : 's'}${visited[best.key] ? '' : ', and it’s a new dock'} (${Math.round(haversine(from, best) * 3.281)} ft)`);
  }, [me, start, live, stations, visited, chooseStart, locate, toast]);

  /* share card */
  const makeShare = useCallback(async () => {
    const boros = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx'].map((b) => {
      const ps = progress.filter((p) => p.area.boro === b);
      return { b, d: ps.reduce((x, p) => x + p.done, 0), t: ps.reduce((x, p) => x + p.total, 0) };
    }).filter((x) => x.t);
    try {
      const blob = await drawCard({ stations, visited, done: doneCount, total: stations.length, miles: stats?.miles, rides: stats?.rides, areasDone: progress.filter((p) => p.done >= p.total).length, boros, areas, progress });
      setShare((old) => { if (old) URL.revokeObjectURL(old.url); return { blob, url: URL.createObjectURL(blob) }; });
    } catch { toast("Couldn't draw the card"); }
  }, [stations, visited, doneCount, stats, progress, areas, toast]);
  const sendShare = useCallback(async () => {
    if (!share) return;
    const file = new File([share.blob], 'every-dock.png', { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Every Dock', text: `${doneCount} of ${stations.length} Citi Bike docks and counting 🚲` }); return; }
    } catch { return; /* user closed the share sheet */ }
    const a = document.createElement('a'); a.href = share.url; a.download = 'every-dock.png'; a.click();
  }, [share, doneCount]);

  /* offline: cache the app with a service worker and say when we're running on saved data */
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(() => {});
    const up = () => { setOnline(true); refreshLiveRef.current?.(); };
    const down = () => { setOnline(false); toast("You're offline. Your route and saved dock data still work."); };
    setOnline(navigator.onLine);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, [toast]);


  /* train + bike: the densest pockets of docks you haven't done, with the train stop to get there */
  useEffect(() => { if (tab === 'areas' && !subway.length) loadSubway().then(setSubway).catch(() => {}); }, [tab, subway.length]);
  const clusters = useMemo(() => (tab === 'areas' && stations.length ? findClusters(stations, visited, subway, { nj: prefs.nj, me: me ?? start, count: 5 }) : []), [tab, stations, visited, subway, prefs.nj, me, start]);
  const rideCluster = useCallback((i: number) => {
    const c = clusters[i]; if (!c) return;
    const at = c.train?.at ?? c.center;
    const pool = stations.filter((s) => c.ids.includes(s.id));
    const first = pool.reduce((b, s) => (haversine(at, s) < haversine(at, b) ? s : b), pool[0]);
    const st: StartPoint = { lat: first.lat, lon: first.lon, label: first.name, sid: first.id };
    setStart(st);
    doPlan(st, { area: '', style: 'cluster', by: 'stops', n: Math.max(1, c.ids.filter((id) => id !== first.id).length), end: prefs.end === 'open' ? 'subway' : prefs.end });
  }, [clusters, stations, setStart, doPlan, prefs.end]);

  /* in-app turn-by-turn navigation */
  useEffect(() => { try { setSim(new URLSearchParams(location.search).has('sim')); } catch { /* ignore */ } }, []);
  const startNav = useCallback(() => {
    if (!plan) return;
    try { window.speechSynthesis?.speak(new SpeechSynthesisUtterance('')); } catch { /* unlock voice on iOS */ }
    if (!sim) startRide();
    setFollow(true); setNavOn(true); setSheet('peek'); setSelDock(null);
    const at = me ?? plan.start;
    api.current?.fly(at, 17);
  }, [plan, sim, startRide, me]);
  const endNav = useCallback(() => {
    setNavOn(false); setNavLine(null); setHeading(null);
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    if (!sim) stopRide();
    setSheet('half');
  }, [sim, stopRide]);

  /* sync handshake with the bookmarklet */
  const ridesRef = useRef(rides); ridesRef.current = rides;
  useEffect(() => {
    const onMsg = (e: MessageEvent) => { if (e.origin === CB_ORIGIN && isPayload(e.data)) importRides(e.data); };
    const announce = () => {
      if (location.hash !== '#sync') return;
      setTab('sync'); setSheet('full');
      if (window.opener) { try { (window.opener as Window).postMessage({ type: 'ed-ready', known: ridesRef.current.map((r) => r.id) }, CB_ORIGIN); } catch { /* noop */ } }
    };
    window.addEventListener('message', onMsg);
    window.addEventListener('hashchange', announce);
    const t = window.setTimeout(announce, 300); // after persisted rides are read
    return () => { window.removeEventListener('message', onMsg); window.removeEventListener('hashchange', announce); window.clearTimeout(t); };
  }, [importRides]);

  /* resize map when the layout changes */
  useEffect(() => { const t = window.setTimeout(() => api.current?.resize(), 350); return () => window.clearTimeout(t); }, [sheet]);

  const focusArea = useCallback((id: string) => {
    setSelArea(id);
    const pts = stations.filter((s) => s.hood === id);
    if (pts.length) { if (!isDesk()) setSheet('peek'); requestAnimationFrame(() => api.current?.fit(pts, 16)); }
  }, [stations]);

  const tabs: { id: Tab; label: string }[] = [{ id: 'plan', label: 'Ride' }, { id: 'areas', label: 'Areas' }, { id: 'stats', label: 'Stats' }, { id: 'sync', label: 'Sync' }];

  return (
    <>
      <MapView
        stations={stations} visited={visited} areas={areas} areaPct={areaPct} mode={mode} plan={plan} start={start} me={me} heading={heading} navLine={navLine}
        selectedArea={selArea} selectedDock={selDock?.id ?? ''} newKeys={newKeys} tiles dark={theme.dark} minDocks={live && prefs.skipFull ? (prefs.minDocks ?? 2) : 0} bottomInset={bottomInset} leftInset={leftInset}
        onDock={(s) => setSelDock(s)}
        onArea={(id) => { setSelArea(id); setTab('areas'); if (sheetRef.current === 'peek') setSheet('half'); }}
        onReady={(a) => { api.current = a; }}
        onUserMove={() => { if (followRef.current && watchId.current != null) setFollow(false); }}
      />
      <Hud done={doneCount} total={stations.length} onClick={() => { setTab('stats'); setSheet(isDesk() ? sheet : 'full'); }} />
      <div className="mapbtns">
        <button type="button" aria-label="Show my location" title="My location" onClick={() => locate()}>
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="7.5" fill="none" /></svg>
        </button>
        <button type="button" className={mode === 'areas' ? 'on' : ''} aria-pressed={mode === 'areas'} aria-label="Neighborhood progress view" title="Neighborhood progress" onClick={() => setMode((m) => (m === 'dots' ? 'areas' : 'dots'))}>
          <svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></svg>
        </button>
        <button type="button" aria-label={`Theme: ${theme.pref}. Tap to change.`} title={`Theme: ${theme.pref}`}
          onClick={() => { const n = theme.cycle(); toast(n === 'system' ? 'Theme: match my device' : n === 'light' ? 'Theme: light' : 'Theme: dark'); }}>
          {theme.pref === 'light'
            ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
            : theme.pref === 'dark'
              ? <svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" style={{ fill: 'currentColor' }} /></svg>
              : <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" style={{ fill: 'none' }} /><path d="M12 4a8 8 0 0 1 0 16z" style={{ fill: 'currentColor' }} /></svg>}
        </button>
        <button type="button" aria-label="Show the whole system" title="Whole system" onClick={() => api.current?.fit(stations.filter((s) => s.r === 'N' || prefs.nj))}>
          <svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
        </button>
      </div>
      <div className="legend">
        {mode === 'dots'
          ? <><span className="lg" style={{ ['--c' as string]: '#1a8cff' }}>Visited</span><span className="lg" style={{ ['--c' as string]: '#8b96ab' }}>Not yet</span>{newLeft > 0 && <span className="lg" style={{ ['--c' as string]: '#a855f7' }}>New</span>}{live && prefs.skipFull && <span className="lg fullring">Too full now</span>}{plan && <span className="lg" style={{ ['--c' as string]: '#e8312f' }}>Route</span>}</>
          : <><span className="lg ramp">0% → 60%+</span><span className="lg" style={{ ['--c' as string]: '#16a34a' }}>Done</span></>}
      </div>

      {selDock && (
        <DockCard
          s={selDock} isNew={newKeys.has(selDock.key) ? seen[selDock.key] : undefined} visit={visited[selDock.key]} live={live} area={areas.find((a) => a.id === selDock.hood)} me={me}
          onClose={() => setSelDock(null)}
          onStart={() => { chooseStart({ lat: selDock.lat, lon: selDock.lon, label: selDock.name, sid: selDock.id }); setSelDock(null); setTab('plan'); if (sheet === 'peek') setSheet('half'); }}
          onToggle={() => toggleManual(selDock)}
          onArea={() => { focusArea(selDock.hood); setTab('areas'); setSelDock(null); }}
        />
      )}

      <Sheet state={sheet} onState={setSheet} header={
        <nav className="tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => { setTab(t.id); if (sheet === 'peek') setSheet('half'); }}>{t.label}</button>
          ))}
        </nav>
      }>
        {tab === 'plan' && (
          <RidePanel
            stations={stations} live={live} areas={progress} start={start} plan={plan} prefs={prefs} planning={planning} me={me} newLeft={newLeft}
            onBike={startWithBike} onSetHome={(h) => { setPrefs({ ...prefs, home: h, end: 'home' }); toast(`Home set: ${h.label}`); }}
            onPrefs={(p) => setPrefs({ ...prefs, ...p })}
            onStart={chooseStart} onLocate={() => locate()} onPlan={() => doPlan()}
            onReplanFromMe={() => locate((p) => doPlan({ ...p, label: 'My location' }))}
            onToggleDone={toggleDone} onSwap={swapStop} onClear={() => { setPlan(null); stopRide(); }}
            tracking={tracking} follow={follow} arrivedId={arrivedId} onStartRide={startRide} onStopRide={stopRide} onNav={startNav}
            onFollow={() => { setFollow(true); if (me) api.current?.pan(me); }}
            onFocusStop={(p) => { api.current?.fly(p, 16); if (!isDesk()) setSheet('peek'); }}
          />
        )}
        {tab === 'areas' && (
          <AreasPanel progress={progress} selected={selArea} start={start ?? me}
            campaign={campaign} stations={stations} visited={visited} busy={planning} clusters={clusters} areaName={(id) => areas.find((a) => a.id === id)?.name ?? ''} onRideCluster={rideCluster} onShowCluster={(i) => { const c = clusters[i]; if (!c) return; if (!isDesk()) setSheet('peek'); requestAnimationFrame(() => api.current?.fit([...stations.filter((s) => c.ids.includes(s.id)), ...(c.train ? [c.train.at] : [])], 16)); }}
            onCampaign={startCampaign} onRideCampaign={rideCampaign} onEndCampaign={() => setCampaign(null)}
            onSelect={focusArea}
            onPlanHere={(id) => {
              const pts = stations.filter((s) => s.hood === id);
              const c = pts.reduce((a, s) => ({ lat: a.lat + s.lat / pts.length, lon: a.lon + s.lon / pts.length }), { lat: 0, lon: 0 });
              const from: StartPoint | null = start ?? (me ? { ...me, label: 'My location' } : null);
              const startPt: StartPoint = from && haversine(from, c) < 5000 ? from : { ...c, label: `Middle of ${areas.find((a) => a.id === id)?.name ?? 'area'}` };
              if (startPt !== start) setStart(startPt);
              setPrefs({ ...prefs, area: id });
              doPlan(startPt, { area: id });
            }}
          />
        )}
        {tab === 'stats' && <StatsPanel stats={stats} stations={stations} visited={visited} progress={progress} rides={rides} onShare={makeShare} />}
        {tab === 'sync' && <SyncPanel rides={rides.length} syncedAt={syncedAt} manualCount={Object.keys(manual).length} onImport={importRides} onClearManual={() => { setManual({}); toast('Cleared'); }} />}
      </Sheet>

      {navOn && plan && (
        <NavView plan={plan} me={me} muted={muted} sim={sim}
          onMute={() => setMuted(!muted)}
          onDone={(id) => { if (!plan.done.includes(id)) toggleDone(id); }}
          onExit={endNav}
          onLine={setNavLine}
          onSimPos={(q, h) => { setMe(q); setHeading(h); if (followRef.current) api.current?.pan(q); }}
          onOverview={() => {
            if (followRef.current) { setFollow(false); api.current?.fit([...(me ? [me] : []), ...plan.stops.filter((s) => !plan.done.includes(s.id)), ...(plan.finish ? [plan.finish] : [])]); }
            else { setFollow(true); if (me) api.current?.fly(me, 17); }
          }}
        />
      )}
      {share && (
        <div className="sharebox" role="dialog" aria-label="Share your progress" onClick={() => setShare(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={share.url} alt={`${doneCount} of ${stations.length} Citi Bike docks visited`} />
            <div className="shareacts">
              {typeof navigator !== 'undefined' && 'share' in navigator && <button type="button" className="pri" onClick={sendShare}>Share</button>}
              <a href={share.url} download="every-dock.png" className={typeof navigator !== 'undefined' && 'share' in navigator ? '' : 'pri'}>Save image</a>
              <button type="button" onClick={() => setShare(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
      {!online && <div className="offline-pill">Offline · using saved data</div>}
      <div id="toast" className={toastMsg ? 'on' : ''} role="status" aria-live="polite">{toastMsg}</div>
    </>
  );
}
