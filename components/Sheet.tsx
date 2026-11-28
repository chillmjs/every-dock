'use client';
import { useRef, type ReactNode } from 'react';

export type SheetState = 'peek' | 'half' | 'full';
const ORDER: SheetState[] = ['peek', 'half', 'full'];

/** Bottom sheet on phones (drag the handle or tabs between three heights); a fixed side panel on desktop via CSS. */
export default function Sheet({ state, onState, header, children }: { state: SheetState; onState: (s: SheetState) => void; header: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ y0: number; t0: number; moved: boolean; id: number } | null>(null);

  const snapY = (s: SheetState, h: number) => (s === 'full' ? 0 : s === 'half' ? h * 0.46 : h - 128);
  const currentY = () => {
    const el = ref.current!;
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return m.m42;
  };

  const down = (e: React.PointerEvent) => {
    if (window.matchMedia('(min-width: 900px)').matches) return;
    if ((e.target as HTMLElement).closest('button') && !(e.target as HTMLElement).closest('.grab')) {
      drag.current = { y0: e.clientY, t0: currentY(), moved: false, id: e.pointerId };
      return; // tabs: allow tap, start drag only if it moves
    }
    drag.current = { y0: e.clientY, t0: currentY(), moved: false, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current, el = ref.current; if (!d || !el) return;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) { d.moved = true; el.classList.add('drag'); try { (e.currentTarget as HTMLElement).setPointerCapture(d.id); } catch { /* noop */ } }
    const h = el.offsetHeight;
    el.style.transform = `translateY(${Math.max(0, Math.min(h - 100, d.t0 + dy))}px)`;
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current, el = ref.current; drag.current = null; if (!d || !el) return;
    el.classList.remove('drag');
    if (!d.moved) {
      if ((e.target as HTMLElement).closest('.grab')) onState(ORDER[(ORDER.indexOf(state) + 1) % 3]);
      return;
    }
    const h = el.offsetHeight, y = currentY(), v = e.clientY - d.y0;
    el.style.transform = '';
    let best: SheetState = state, bd = Infinity;
    for (const s of ORDER) { const dd = Math.abs(snapY(s, h) - (y + v * 0.15)); if (dd < bd) { bd = dd; best = s; } }
    onState(best);
  };

  return (
    <section className="sheet" ref={ref} data-state={state} aria-label="Controls">
      <div className="sheet-top" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="grab" role="button" aria-label="Resize panel" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onState(ORDER[(ORDER.indexOf(state) + 1) % 3]); }}><span /></div>
        {header}
      </div>
      <div className="body">{children}</div>
    </section>
  );
}
