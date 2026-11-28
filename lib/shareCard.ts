import type { Station, VisitedMap } from './types';

export interface CardData {
  stations: Station[];
  visited: VisitedMap;
  done: number;
  total: number;
  miles?: number;
  rides?: number;
  areasDone: number;
  boros: { b: string; d: number; t: number }[];
}

const W = 1080, H = 1920;
const HEAD = '"Barlow Semi Condensed", "Barlow", system-ui, sans-serif';
const BODY = '"Barlow", system-ui, sans-serif';

/** A 1080×1920 story image: big count, a map of every dock, and a few stats. */
export async function drawCard(d: CardData): Promise<Blob> {
  try { await Promise.all([document.fonts.load(`700 120px ${HEAD}`), document.fonts.load(`600 40px ${BODY}`)]); } catch { /* system font is fine */ }
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;

  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a1631'); bg.addColorStop(1, '#0d2150');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);

  const pct = d.total ? (d.done / d.total) * 100 : 0;
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#8fb3ff'; g.font = `700 40px ${HEAD}`;
  g.fillText('EVERY DOCK · CITI BIKE', 72, 150);
  g.fillStyle = '#ffffff'; g.font = `700 230px ${HEAD}`;
  g.fillText(d.done.toLocaleString(), 64, 380);
  const cw = g.measureText(d.done.toLocaleString()).width;
  g.font = `600 56px ${BODY}`; g.fillStyle = '#c9d8f5';
  g.fillText(`/ ${d.total.toLocaleString()} docks`, 64 + cw + 24, 380);
  g.font = `700 64px ${HEAD}`; g.fillStyle = '#4ade80';
  g.fillText(`${pct < 10 ? pct.toFixed(1) : Math.round(pct)}% of Citi Bike visited`, 72, 470);

  // progress bar
  rr(g, 72, 510, W - 144, 22, 11, '#1c2f5c');
  rr(g, 72, 510, Math.max(22, (W - 144) * Math.min(1, pct / 100)), 22, 11, '#3ea0ff');

  // map
  const pts = d.stations.filter((s) => s.r === 'N' || d.visited[s.key]);
  const box = { x: 60, y: 580, w: W - 120, h: 900 };
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const s of pts) { la0 = Math.min(la0, s.lat); la1 = Math.max(la1, s.lat); lo0 = Math.min(lo0, s.lon); lo1 = Math.max(lo1, s.lon); }
  const k = Math.cos(((la0 + la1) / 2) * Math.PI / 180);
  const sc = Math.min(box.w / ((lo1 - lo0) * k || 1), box.h / ((la1 - la0) || 1));
  const ox = box.x + (box.w - (lo1 - lo0) * k * sc) / 2, oy = box.y + (box.h - (la1 - la0) * sc) / 2;
  const P = (s: Station): [number, number] => [ox + (s.lon - lo0) * k * sc, oy + (la1 - s.lat) * sc];
  g.fillStyle = '#2b3d6b';
  for (const s of pts) if (!d.visited[s.key]) { const [x, y] = P(s); g.beginPath(); g.arc(x, y, 3.2, 0, 7); g.fill(); }
  g.shadowColor = 'rgba(62,160,255,.9)'; g.shadowBlur = 14; g.fillStyle = '#3ea0ff';
  for (const s of pts) if (d.visited[s.key]) { const [x, y] = P(s); g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); }
  g.shadowBlur = 0;

  // stats row
  const cells: [string, string][] = [];
  if (d.miles != null) cells.push([Math.round(d.miles).toLocaleString(), 'miles ridden']);
  if (d.rides != null) cells.push([d.rides.toLocaleString(), 'rides']);
  cells.push([String(d.areasDone), d.areasDone === 1 ? 'area finished' : 'areas finished']);
  const cwid = (W - 144) / cells.length;
  cells.forEach(([v, l], i) => {
    const x = 72 + i * cwid;
    g.fillStyle = '#fff'; g.font = `700 84px ${HEAD}`; g.fillText(v, x, 1580);
    g.fillStyle = '#8fa6d4'; g.font = `500 34px ${BODY}`; g.fillText(l, x, 1625);
  });

  // boroughs
  const bw = (W - 144 - 24 * (d.boros.length - 1)) / Math.max(1, d.boros.length);
  d.boros.forEach((b, i) => {
    const x = 72 + i * (bw + 24), p = b.t ? b.d / b.t : 0;
    g.fillStyle = '#c9d8f5'; g.font = `600 28px ${BODY}`; g.fillText(b.b === 'New Jersey' ? 'NJ' : b.b, x, 1700);
    rr(g, x, 1716, bw, 14, 7, '#1c2f5c'); rr(g, x, 1716, Math.max(14, bw * p), 14, 7, '#3ea0ff');
    g.fillStyle = '#fff'; g.font = `700 30px ${HEAD}`; g.fillText(`${Math.round(p * 100)}%`, x, 1768);
  });

  g.fillStyle = '#6f86b8'; g.font = `500 32px ${BODY}`;
  g.fillText(new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), 72, 1860);
  g.textAlign = 'right'; g.fillText('every-dock.vercel.app', W - 72, 1860);

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('canvas'))), 'image/png'));
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, c: string) {
  g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
}
