'use client';
import { useEffect, useRef, useState } from 'react';
import { bookmarklet } from '@/lib/sync';

export default function SyncPanel({ rides, syncedAt, manualCount, onImport, onClearManual }: {
  rides: number; syncedAt: number; manualCount: number; onImport: (x: unknown) => void; onClearManual: () => void;
}) {
  const [code, setCode] = useState('');
  const [paste, setPaste] = useState('');
  const [copied, setCopied] = useState(false);
  const bm = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const c = bookmarklet(location.origin);
    setCode(c);
    // React blocks javascript: URLs in href, so set it on the element directly.
    if (bm.current) bm.current.setAttribute('href', c);
  }, []);

  return (
    <div className="view on">
      <h2>Keep it up to date</h2>
      <p>Your ride history is behind your Citi Bike login, so this site can&apos;t read it on its own. The Sync bookmark reads it in <i>your</i> browser and hands it to this page. Nothing gets uploaded, and rides are saved on this device only.</p>
      <ol className="steps">
        <li><b>Once, on a computer:</b> drag this button to your bookmarks bar<br />
          <a ref={bm} className="bm" onClick={(e) => e.preventDefault()}>⟳ Sync Every Dock</a></li>
        <li>Sign in at <a href="https://account.citibikenyc.com/ride-history" target="_blank" rel="noopener noreferrer">account.citibikenyc.com/ride-history</a>.</li>
        <li>Click the bookmark. This site opens and new rides flow in. The first sync takes about 2 minutes, and after that it&apos;s seconds.</li>
      </ol>
      <details className="field"><summary>On a phone</summary>
        <p className="mute">Bookmark any page, edit the bookmark, and paste this code in as its address. Then open your ride history and tap the bookmark.</p>
        <textarea readOnly rows={4} value={code} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="ghost" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* user can select manually */ } }}>{copied ? 'Copied ✓' : 'Copy code'}</button>
      </details>
      <details className="field"><summary>Popup blocked? Paste the data</summary>
        <textarea rows={4} placeholder='{"type":"ed-rides",...}' value={paste} onChange={(e) => setPaste(e.target.value)} />
        <button type="button" className="ghost" onClick={() => { try { onImport(JSON.parse(paste)); setPaste(''); } catch { onImport(null); } }}>Import</button>
      </details>
      <p className="mute">{rides ? `${rides.toLocaleString()} rides saved on this device. Last sync ${new Date(syncedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'No rides synced on this device yet, so the map uses the Nov 28, 2026 snapshot.'}</p>
      <h3>Marked by hand</h3>
      <p className="mute">{manualCount ? `${manualCount} dock${manualCount === 1 ? '' : 's'} marked with "Got it" or "Mark visited". A sync covers them with real rides.` : 'None yet.'}</p>
      {manualCount > 0 && <button type="button" className="ghost" onClick={onClearManual}>Clear hand-marked docks</button>}
    </div>
  );
}
