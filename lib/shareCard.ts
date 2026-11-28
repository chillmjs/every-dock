import type { Area, AreaProgress, Station, VisitedMap } from './types';

export interface CardData {
  stations: Station[];
  visited: VisitedMap;
  done: number;
  total: number;
  miles?: number;
  rides?: number;
  areasDone: number;
  boros: { b: string; d: number; t: number }[];
  areas: Area[];
  progress: AreaProgress[];
}

// Instagram story canvas. Its own UI covers roughly the top 220px and bottom 260px, so content stays between.
const W = 1080, H = 1920, SAFE_TOP = 230, SAFE_BOT = H - 270;
const HEAD = '"Barlow Semi Condensed", "Barlow", system-ui, sans-serif';
const BODY = '"Barlow", system-ui, sans-serif';
const BLUE = '#3ea0ff', GREEN = '#4ade80';

/** A 1080×1920 story image: big count, a real map of the city with your docks glowing, and a few stats. */
export async function drawCard(d: CardData): Promise<Blob> {
  try { await Promise.all([document.fonts.load(`700 200px ${HEAD}`), document.fonts.load(`600 40px ${BODY}`), document.fonts.load(`500 30px ${BODY}`)]); } catch { /* system font is fine */ }
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;

  // background: deep navy with a soft glow behind the map
  g.fillStyle = '#071027'; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W / 2, 1060, 60, W / 2, 1060, 760);
  glow.addColorStop(0, 'rgba(40,110,255,.30)'); glow.addColorStop(1, 'rgba(40,110,255,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);

  const pct = d.total ? (d.done / d.total) * 100 : 0;
  const pctTxt = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = d.stations.filter((s) => d.visited[s.key]?.first?.startsWith(month)).length;

  // ---- header
  let y = SAFE_TOP + 40;
  g.textBaseline = 'alphabetic';
  g.fillStyle = BLUE; g.font = `700 34px ${HEAD}`;
  spaced(g, 'EVERY DOCK  ·  CITI BIKE NYC', 72, y, 4);
  y += 210;
  g.fillStyle = '#fff'; g.font = `700 230px ${HEAD}`;
  const big = d.done.toLocaleString();
  g.fillText(big, 64, y);
  const bw = g.measureText(big).width;
  g.font = `600 50px ${BODY}`; g.fillStyle = '#c9d8f5';
  g.fillText('docks', 64 + bw + 22, y - 96);
  g.fillText(`of ${d.total.toLocaleString()}`, 64 + bw + 22, y - 36);
  y += 70;
  g.font = `700 58px ${HEAD}`; g.fillStyle = GREEN;
  g.fillText(`${pctTxt} of the whole system`, 72, y);
  if (thisMonth > 0) {
    const tw = g.measureText(`${pctTxt} of the whole system`).width;
    pill(g, `+${thisMonth} this month`, 72 + tw + 24, y - 44, '#16341f', GREEN);
  }

  // progress bar with milestone ticks
  y += 40;
  const bx = 72, bwid = W - 144;
  rr(g, bx, y, bwid, 20, 10, '#16264d');
  rr(g, bx, y, Math.max(20, bwid * Math.min(1, pct / 100)), 20, 10, BLUE);
  g.font = `600 22px ${BODY}`; g.fillStyle = '#6f86b8'; g.textAlign = 'center';
  for (const m of [10, 25, 50, 75]) { const x = bx + (bwid * m) / 100; g.fillStyle = pct >= m ? '#9cc6ff' : '#3a4f80'; g.fillRect(x - 1, y - 6, 2, 32); g.fillText(`${m}%`, x, y + 56); }
  g.textAlign = 'left';

  // ---- map
  const top = y + 90, bottom = SAFE_BOT - 330;
  drawMap(g, d, { x: 30, y: top, w: W - 60, h: bottom - top });

  // ---- stats row
  y = bottom + 40;
  const cells: [string, string][] = [];
  if (d.miles != null) cells.push([Math.round(d.miles).toLocaleString(), 'miles ridden']);
  if (d.rides != null) cells.push([d.rides.toLocaleString(), 'rides']);
  cells.push([String(d.areasDone), d.areasDone === 1 ? 'area at 100%' : 'areas at 100%']);
  const cw = (W - 144) / cells.length;
  cells.forEach(([v, l], i) => {
    const x = 72 + i * cw;
    g.fillStyle = '#fff'; g.font = `700 92px ${HEAD}`; g.fillText(v, x, y + 80);
    g.fillStyle = '#8fa6d4'; g.font = `500 32px ${BODY}`; g.fillText(l, x, y + 124);
  });

  // boroughs
  y += 175;
  const n = Math.max(1, d.boros.length), gap = 22, w1 = (W - 144 - gap * (n - 1)) / n;
  d.boros.forEach((b, i) => {
    const x = 72 + i * (w1 + gap), p = b.t ? b.d / b.t : 0;
    g.fillStyle = '#c9d8f5'; g.font = `600 27px ${BODY}`; g.fillText(b.b === 'New Jersey' ? 'NJ' : b.b, x, y);
    g.fillStyle = '#fff'; g.font = `700 27px ${HEAD}`; g.textAlign = 'right'; g.fillText(`${Math.round(p * 100)}%`, x + w1, y); g.textAlign = 'left';
    rr(g, x, y + 14, w1, 12, 6, '#16264d'); rr(g, x, y + 14, Math.max(12, w1 * p), 12, 6, BLUE);
  });

  // footer (still inside the safe area)
  g.fillStyle = '#6f86b8'; g.font = `500 30px ${BODY}`;
  g.fillText(new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), 72, SAFE_BOT - 4);
  g.textAlign = 'right'; g.fillStyle = '#9cc6ff'; g.font = `600 30px ${BODY}`;
  g.fillText('every-dock.vercel.app', W - 72, SAFE_BOT - 4);
  g.textAlign = 'left';

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('canvas'))), 'image/png'));
}

/** NYC land from the neighborhood shapes (tinted by how done each one is), then every dock, visited ones glowing. */
function drawMap(g: CanvasRenderingContext2D, d: CardData, box: { x: number; y: number; w: number; h: number }) {
  const pts = d.stations.filter((s) => s.r === 'N' || d.visited[s.key]);
  if (!pts.length) return;
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const s of pts) { la0 = Math.min(la0, s.lat); la1 = Math.max(la1, s.lat); lo0 = Math.min(lo0, s.lon); lo1 = Math.max(lo1, s.lon); }
  const padLat = (la1 - la0) * 0.03, padLon = (lo1 - lo0) * 0.03;
  la0 -= padLat; la1 += padLat; lo0 -= padLon; lo1 += padLon;
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const sc = Math.min(box.w / ((lo1 - lo0) * k), box.h / (la1 - la0));
  const ox = box.x + (box.w - (lo1 - lo0) * k * sc) / 2, oy = box.y + (box.h - (la1 - la0) * sc) / 2;
  const X = (lon: number) => ox + (lon - lo0) * k * sc, Y = (lat: number) => oy + (la1 - lat) * sc;

  g.save();
  g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
  const pctOf = new Map(d.progress.map((p) => [p.area.id, p.total ? p.done / p.total : null]));
  for (const a of d.areas) {
    const f = a.feature; if (!f) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    g.beginPath();
    for (const poly of polys) for (const ring of poly) ring.forEach(([lon, lat], i) => (i ? g.lineTo(X(lon), Y(lat)) : g.moveTo(X(lon), Y(lat))));
    const p = pctOf.get(a.id);
    g.fillStyle = p == null || p === 0 ? '#111f42' : p >= 1 ? 'rgba(74,222,128,.42)' : `rgba(62,160,255,${0.1 + p * 0.45})`;
    g.fill('evenodd');
    g.strokeStyle = 'rgba(120,150,220,.16)'; g.lineWidth = 1.2; g.stroke();
  }
  const r = Math.max(2.2, Math.min(4, sc * 0.0016));
  g.fillStyle = 'rgba(150,170,215,.32)';
  for (const s of pts) if (!d.visited[s.key]) { g.beginPath(); g.arc(X(s.lon), Y(s.lat), r * 0.8, 0, 7); g.fill(); }
  g.shadowColor = 'rgba(62,160,255,.95)'; g.shadowBlur = 16; g.fillStyle = '#7cc0ff';
  for (const s of pts) if (d.visited[s.key]) { g.beginPath(); g.arc(X(s.lon), Y(s.lat), r * 1.7, 0, 7); g.fill(); }
  g.shadowBlur = 0; g.fillStyle = '#ffffff';
  for (const s of pts) if (d.visited[s.key]) { g.beginPath(); g.arc(X(s.lon), Y(s.lat), r * 0.7, 0, 7); g.fill(); }
  g.restore();
}

function spaced(g: CanvasRenderingContext2D, t: string, x: number, y: number, sp: number) {
  for (const ch of t) { g.fillText(ch, x, y); x += g.measureText(ch).width + sp; }
}
function pill(g: CanvasRenderingContext2D, t: string, x: number, y: number, bg: string, fg: string) {
  g.font = `700 32px ${HEAD}`;
  const w = g.measureText(t).width + 36;
  rr(g, x, y, w, 56, 28, bg);
  g.fillStyle = fg; g.fillText(t, x + 18, y + 39);
}
function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, c: string) {
  g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
}
