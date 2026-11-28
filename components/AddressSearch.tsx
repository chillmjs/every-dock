'use client';
import { useEffect, useRef, useState } from 'react';
import { geocode, type Place } from '@/lib/geocode';
import type { StartPoint } from '@/lib/types';

/** Type an address or a place; pick a result. */
export default function AddressSearch({ id, placeholder, onPick }: { id: string; placeholder: string; onPick: (p: StartPoint) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Place[]>([]);
  const [hi, setHi] = useState(0);
  const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (q.trim().length < 3) { setRes([]); return; }
    const t = setTimeout(async () => {
      ctl.current?.abort(); const c = new AbortController(); ctl.current = c;
      setBusy(true);
      try { const r = await geocode(q, c.signal); if (!c.signal.aborted) { setRes(r); setHi(0); } } finally { if (!c.signal.aborted) setBusy(false); }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (p: Place) => { onPick({ lat: p.lat, lon: p.lon, label: p.label }); setQ(''); setRes([]); };

  return (
    <div className="searchwrap addr">
      <input id={id} placeholder={placeholder} autoComplete="street-address" enterKeyHint="search" value={q}
        onChange={(e) => setQ(e.target.value)} onBlur={() => setTimeout(() => setRes([]), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, res.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter' && res[hi]) { e.preventDefault(); pick(res[hi]); }
        }}
        role="combobox" aria-expanded={res.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" />
      {busy && <span className="addrspin" aria-hidden>…</span>}
      {res.length > 0 && (
        <ul className="sugg" id={`${id}-list`} role="listbox">
          {res.map((p, i) => (
            <li key={`${p.lat},${p.lon}`} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
              <span>📍 {p.label}</span><small>{p.sub}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
