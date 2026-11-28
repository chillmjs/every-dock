'use client';
import 'leaflet/dist/leaflet.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import L from 'leaflet';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';

// MapLibre's web worker is shipped as a static file (copied on install) so bundling can't break its URL.
setWorkerUrl('/maplibre-gl-worker.mjs');
import { useEffect, useRef } from 'react';
import type { FeatureCollection } from 'geojson';
import type { Area, LatLon, Plan, StartPoint, Station, VisitedMap } from '@/lib/types';

export interface MapApi {
  fit: (pts: LatLon[], maxZoom?: number) => void;
  fly: (p: LatLon, zoom?: number) => void;
  pan: (p: LatLon) => void;
  resize: () => void;
}

interface Props {
  stations: Station[];
  visited: VisitedMap;
  areas: Area[];
  areaPct: Map<string, number>;
  mode: 'dots' | 'areas';
  plan: Plan | null;
  start: StartPoint | null;
  me: LatLon | null;
  heading?: number | null;
  navLine?: [number, number][] | null;
  selectedArea: string;
  selectedDock: string;
  tiles: boolean;
  dark: boolean;
  newKeys: Set<string>;
  minDocks: number; // unvisited docks with fewer open spots get an orange ring
  bottomInset: () => number;
  leftInset: () => number;
  onDock: (s: Station) => void;
  onArea: (id: string) => void;
  onReady: (api: MapApi) => void;
  onUserMove?: () => void;
}

const LABELS: [string, number, number][] = [
  ['MANHATTAN', 40.785, -73.968], ['BROOKLYN', 40.665, -73.952], ['QUEENS', 40.742, -73.872],
  ['THE BRONX', 40.848, -73.885], ['JERSEY CITY', 40.718, -74.063], ['HOBOKEN', 40.746, -74.033],
];

function ramp(p: number, dark: boolean) {
  if (p >= 1) return '#16a34a';
  const a = dark ? [27, 42, 77] : [226, 233, 244], b = dark ? [26, 140, 255] : [11, 61, 145];
  const t = Math.pow(Math.min(1, p / 0.6), 0.8);
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
}

export default function MapView(p: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const g = useRef<{ dots: L.LayerGroup; areas: L.GeoJSON | null; route: L.LayerGroup; marks: L.LayerGroup; dotR: L.Canvas } | null>(null);
  const props = useRef(p);
  props.current = p;
  const dark = p.dark;
  const glRef = useRef<{ setDark: (d: boolean) => void } | null>(null);
  const baseRef = useRef<L.GeoJSON | null>(null);

  /* init once */
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, preferCanvas: true, zoomSnap: 0.5, attributionControl: true }).setView([40.735, -73.95], 12);
    map.current = m;
    m.attributionControl.setPrefix(false);
    ['base', 'areas', 'dots', 'route'].forEach((n, i) => { m.createPane(n); m.getPane(n)!.style.zIndex = String(250 + i * 60); });
    const baseStyle = (f?: { properties?: { k?: string } }): L.PathOptions => {
      const css = getComputedStyle(document.documentElement), d = props.current.dark;
      return f?.properties?.k === 'ctx'
        ? { color: 'transparent', fillColor: css.getPropertyValue('--land2').trim() || '#ebe8e1', fillOpacity: 1, weight: 0 }
        : { color: d ? '#2a3b63' : '#c9c4b8', weight: 1, fillColor: css.getPropertyValue('--land').trim() || '#f7f6f2', fillOpacity: 1 };
    };
    const drawBase = () => {
      fetch('/data/basemap.json').then((r) => r.json()).then((fc: FeatureCollection) => {
        baseRef.current = L.geoJSON(fc, { pane: 'base', interactive: false, style: (f) => baseStyle(f as { properties?: { k?: string } }) }).addTo(m);
        glRef.current = { setDark: () => baseRef.current?.setStyle((f) => baseStyle(f as { properties?: { k?: string } })) };
        m.attributionControl.addAttribution('Boundaries: NYC Open Data');
        LABELS.forEach(([t, lat, lon]) => L.marker([lat, lon], { interactive: false, icon: L.divIcon({ className: '', html: `<span class="boroLbl">${t}</span>`, iconSize: [0, 0] }) }).addTo(m));
      }).catch(() => {});
    };
    if (props.current.tiles) {
      // OpenFreeMap vector basemap (no API key): Positron by day, Dark at night.
      try {
        const styleUrl = (d: boolean) => `https://tiles.openfreemap.org/styles/${d ? 'dark' : 'positron'}`;
        const gl = maplibreGL({ style: styleUrl(props.current.dark), attributionControl: false }).addTo(m);
        const ml = gl.getMaplibreMap();
        let loaded = false, fails = 0, fellBack = false;
        const tune = () => { // match the app's palette
          const d = props.current.dark;
          try {
            if (ml.getLayer('water')) ml.setPaintProperty('water', 'fill-color', d ? '#0b1a36' : '#cfe0f1');
            if (!d && ml.getLayer('background')) ml.setPaintProperty('background', 'background-color', '#f6f5f1');
          } catch { /* style changed upstream; keep defaults */ }
        };
        ml.on('load', () => { loaded = true; tune(); });
        ml.on('style.load', tune);
        glRef.current = { setDark: (d) => ml.setStyle(styleUrl(d)) };
        const fallback = () => { if (!loaded && !fellBack) { fellBack = true; gl.remove(); drawBase(); } };
        ml.on('error', () => { if (++fails === 3) fallback(); });
        window.setTimeout(fallback, 12000); // basemap service down or very slow: use the built-in map
        m.attributionControl.addAttribution('<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · routing <a href="https://project-osrm.org/" target="_blank" rel="noopener">OSRM</a>');
      } catch {
        drawBase(); // no WebGL: fall back to the built-in map
      }
    } else {
      drawBase();
    }

    L.control.zoom({ position: 'bottomright' }).addTo(m);
    // generous tap tolerance so small dots are easy to hit with a finger
    g.current = { dots: L.layerGroup().addTo(m), areas: null, route: L.layerGroup().addTo(m), marks: L.layerGroup().addTo(m), dotR: L.canvas({ pane: 'dots', padding: 0.4, tolerance: L.Browser.mobile ? 14 : 6 }) };
    const pad = () => ({ paddingTopLeft: L.point(16 + props.current.leftInset(), props.current.leftInset() ? 80 : 140), paddingBottomRight: L.point(props.current.leftInset() ? 16 : 64, 16 + props.current.bottomInset()) }); // phones: clear the counter + legend on top and the map buttons on the right
    props.current.onReady({
      fit: (pts, maxZoom = 15.5) => { if (pts.length) m.fitBounds(L.latLngBounds(pts.map((q) => [q.lat, q.lon])), { ...pad(), maxZoom }); },
      fly: (q, zoom) => {
        const z = zoom ?? Math.max(m.getZoom(), 15);
        const target = m.project([q.lat, q.lon], z).add([-props.current.leftInset() / 2, props.current.bottomInset() / 2]);
        m.flyTo(m.unproject(target, z), z, { duration: 0.6 });
      },
      pan: (q) => {
        const z = m.getZoom();
        const target = m.project([q.lat, q.lon], z).add([-props.current.leftInset() / 2, props.current.bottomInset() / 2]);
        m.panTo(m.unproject(target, z), { animate: true, duration: 0.5 });
      },
      resize: () => m.invalidateSize(),
    });
    m.on('dragstart', () => props.current.onUserMove?.());
    const rz = () => { const z = m.getZoom(); const r = z < 12 ? 2.4 : z < 13 ? 3.2 : z < 14 ? 4 : z < 15.5 ? 5 : 6; g.current!.dots.eachLayer((l) => (l as L.CircleMarker & { _v?: boolean }).setRadius(((l as L.CircleMarker & { _v?: boolean })._v ? r + 0.8 : r))); };
    m.on('zoomend', rz);
    return () => { m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* theme switch */
  const firstTheme = useRef(true);
  useEffect(() => {
    if (firstTheme.current) { firstTheme.current = false; return; }
    glRef.current?.setDark(dark);
  }, [dark]);

  /* docks */
  useEffect(() => {
    const m = map.current, G = g.current; if (!m || !G) return;
    G.dots.clearLayers();
    const z = m.getZoom(), r = z < 12 ? 2.2 : z < 13 ? 3 : z < 14 ? 3.8 : z < 15.5 ? 5 : 7;
    const notC = dark ? '#5d6a88' : '#8b96ab';
    const sorted = [...p.stations].sort((a, b) => Number(!!p.visited[a.key]) - Number(!!p.visited[b.key]));
    for (const s of sorted) {
      const v = !!p.visited[s.key], out = !s.installed || !s.returning, sel = s.id === p.selectedDock;
      const tight = !v && !out && s.docks != null && s.docks < p.minDocks;
      const cm = L.circleMarker([s.lat, s.lon], {
        renderer: G.dotR, radius: v ? r + 0.8 : !out && p.newKeys.has(s.key) ? r + 1.5 : r, weight: sel ? 3 : out ? 1.5 : tight ? 2.5 : 1,
        color: sel ? '#e8312f' : out ? notC : tight ? '#f59e0b' : '#fff', fillColor: v ? '#1a8cff' : p.newKeys.has(s.key) ? '#a855f7' : notC,
        fillOpacity: out ? 0 : p.mode === 'areas' ? 0.55 : 0.95, opacity: p.mode === 'areas' ? 0.6 : 1,
      }) as L.CircleMarker & { _v?: boolean };
      cm._v = v;
      cm.on('click', (e) => { L.DomEvent.stopPropagation(e); props.current.onDock(s); });
      cm.addTo(G.dots);
    }
  }, [p.stations, p.visited, p.mode, p.selectedDock, p.minDocks, p.newKeys, dark]);

  /* neighborhoods */
  useEffect(() => {
    const m = map.current, G = g.current; if (!m || !G) return;
    m.getContainer().classList.toggle('mode-areas', p.mode === 'areas');
    m.getContainer().classList.toggle('mode-dots', p.mode !== 'areas');
    if (G.areas) { G.areas.remove(); G.areas = null; }
    const shaped = p.areas.filter((a) => a.feature);
    if (!shaped.length) return;
    const fc: FeatureCollection = { type: 'FeatureCollection', features: shaped.map((a) => ({ ...a.feature!, properties: { id: a.id } })) };
    const on = p.mode === 'areas';
    G.areas = L.geoJSON(fc, {
      pane: 'areas', interactive: on,
      style: (f) => {
        const id = f?.properties?.id as string, pct = p.areaPct.get(id), sel = id === p.selectedArea;
        return on
          ? { color: sel ? '#e8312f' : dark ? '#0c1730' : '#fff', weight: sel ? 3 : 1, fillColor: pct == null ? 'transparent' : ramp(pct, dark), fillOpacity: pct == null ? 0 : 0.85 }
          : { color: sel ? '#e8312f' : dark ? '#33456e' : '#9aa5ba', weight: sel ? 2.5 : 0.6, opacity: sel ? 1 : 0.5, fill: false, dashArray: sel ? undefined : '2 3' };
      },
      onEachFeature: (f, layer) => { if (on) layer.on('click', () => props.current.onArea(f.properties.id)); },
    }).addTo(m);
  }, [p.areas, p.areaPct, p.mode, p.selectedArea, dark]);

  /* route, start, me */
  useEffect(() => {
    const G = g.current; if (!G) return;
    G.route.clearLayers();
    const plan = p.plan;
    if (plan) {
      const line: L.LatLngExpression[] = plan.geom ?? [plan.start, ...plan.stops, ...(plan.loop ? [plan.start] : [])].map((q) => [q.lat, q.lon] as [number, number]);
      L.polyline(line, { pane: 'route', color: '#fff', weight: 9, opacity: 0.85, interactive: false }).addTo(G.route);
      L.polyline(line, { pane: 'route', color: '#e8312f', weight: 5, opacity: p.navLine ? 0.35 : 0.95, dashArray: plan.geom ? undefined : '7 7', interactive: false }).addTo(G.route);
      if (p.navLine && p.navLine.length > 1) {
        L.polyline(p.navLine, { pane: 'route', color: '#fff', weight: 11, opacity: 0.95, interactive: false }).addTo(G.route);
        L.polyline(p.navLine, { pane: 'route', color: '#1a8cff', weight: 7, opacity: 1, interactive: false }).addTo(G.route);
      }
      if (plan.finish) L.marker([plan.finish.lat, plan.finish.lon], { zIndexOffset: 1000, interactive: false, icon: L.divIcon({ className: '', html: `<div class="stopIcon fin">${plan.finish.why === 'home' ? '⌂' : 'M'}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(G.route);
      const done = new Set(plan.done), cur = plan.stops.findIndex((s) => !done.has(s.id));
      plan.stops.forEach((s, i) => {
        const cls = done.has(s.id) ? 'done' : i === cur ? 'cur' : '';
        L.marker([s.lat, s.lon], { zIndexOffset: 1000 + (i === cur ? 500 : 0), icon: L.divIcon({ className: '', html: `<div class="stopIcon ${cls}">${done.has(s.id) ? '✓' : i + 1}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) })
          .on('click', () => { const st = props.current.stations.find((x) => x.id === s.id); if (st) props.current.onDock(st); })
          .addTo(G.route);
      });
    }
  }, [p.plan, p.navLine]);

  useEffect(() => {
    const G = g.current; if (!G) return;
    G.marks.clearLayers();
    if (p.start) L.marker([p.start.lat, p.start.lon], { interactive: false, zIndexOffset: 900, icon: L.divIcon({ className: '', html: '<div class="startIcon"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(G.marks);
    if (p.me) {
      const hd = p.heading;
      const html = hd == null ? '<div class="meIcon"></div>' : `<div class="meIcon dir"><i style="transform:rotate(${Math.round(hd)}deg)"></i></div>`;
      L.marker([p.me.lat, p.me.lon], { interactive: false, zIndexOffset: 2000, icon: L.divIcon({ className: '', html, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(G.marks);
    }
  }, [p.start, p.me, p.heading]);

  return <div id="map" ref={el} aria-label="Map of Citi Bike docks" />;
}
