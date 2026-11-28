'use client';
import { gmaps } from '@/lib/planner';
import { niceDate, plural } from '@/lib/format';
import type { Area, LatLon, Station, VisitInfo } from '@/lib/types';

interface Props { s: Station; isNew?: string; visit?: VisitInfo; live: boolean; area?: Area; me: LatLon | null; onClose: () => void; onStart: () => void; onToggle: () => void; onArea: () => void }

export default function DockCard({ s, isNew, visit, live, area, me, onClose, onStart, onToggle, onArea }: Props) {
  const classic = s.bikes != null && s.ebikes != null ? Math.max(0, s.bikes - s.ebikes) : null;
  return (
    <div className="dockcard" role="dialog" aria-label={s.name}>
      <button type="button" className="x" onClick={onClose} aria-label="Close">×</button>
      <b className="dn">{s.name}</b>
      {isNew && <span className="newtag">✨ New dock · showed up {niceDate(isNew)}</span>}
      {area && <button type="button" className="darea" onClick={onArea}>{area.name} · {area.boro} ›</button>}
      <div className={visit ? 'dv yes' : 'dv'}>
        {visit ? `✓ Visited${visit.first ? ` · first ${niceDate(visit.first)}` : ''}${visit.src === 'hand' ? ' (marked by hand)' : visit.count ? ` · ${plural(visit.count, 'ride')}` : ''}` : 'Not visited yet'}
      </div>
      {live && s.docks != null && (
        <div className="dlive">
          {!s.installed ? <span className="chip bad">Out of service</span> : <>
            <span className={`chip ${s.docks === 0 ? 'bad' : s.docks <= 2 ? 'bad' : 'ok'}`}>{s.docks === 0 ? 'Full' : plural(s.docks, 'open dock')}</span>
            <span className="chip">{plural(s.ebikes ?? 0, 'e-bike')}</span>
            <span className="chip">{classic} classic</span>
          </>}
        </div>
      )}
      <div className="dacts">
        <button type="button" className="p1" onClick={onStart}>Start here</button>
        <a href={gmaps(me, s)} target="_blank" rel="noopener noreferrer">Directions ↗</a>
        {(!visit || visit.src === 'hand') && <button type="button" onClick={onToggle}>{visit ? 'Unmark' : 'Mark visited'}</button>}
      </div>
    </div>
  );
}
