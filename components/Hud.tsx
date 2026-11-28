'use client';
import { fmt } from '@/lib/format';

export default function Hud({ done, total, onClick }: { done: number; total: number; onClick: () => void }) {
  const pct = total ? done / total : 0;
  const C = 2 * Math.PI * 15.5;
  return (
    <button type="button" className="hud" onClick={onClick} aria-label={`${done} of ${total} docks visited. Open stats.`}>
      <svg className="ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15.5" className="rbg" />
        <circle cx="18" cy="18" r="15.5" className="rfg" style={{ strokeDasharray: C, strokeDashoffset: C * (1 - pct) }} />
      </svg>
      <span className="hudtxt">
        <b>{total ? fmt(done) : '–'}</b><small> / {total ? fmt(total) : '–'} docks</small><br />
        <span className="pct">{total ? `${(pct * 100).toFixed(pct < 0.1 ? 1 : 0)}% of Citi Bike` : 'Loading docks…'}</span>
      </span>
    </button>
  );
}
