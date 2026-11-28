import type { Ride } from './types';

export const CB_ORIGIN = 'https://account.citibikenyc.com';

export interface RidesPayload { type: 'ed-rides'; rides: Ride[]; full?: boolean }

export function isPayload(x: unknown): x is RidesPayload {
  return !!x && typeof x === 'object' && (x as RidesPayload).type === 'ed-rides' && Array.isArray((x as RidesPayload).rides);
}

/** Merge new rides into what we have (dedupe by ride id). */
export function mergeRides(have: Ride[], incoming: Ride[]) {
  const byId = new Map(have.map((r) => [r.id, r]));
  let added = 0;
  for (const r of incoming) {
    if (!r || typeof r.id !== 'string' || typeof r.t !== 'number' || byId.has(r.id)) continue;
    byId.set(r.id, { id: r.id, t: r.t, min: +r.min || 0, p: +r.p || 0, eb: !!r.eb, bike: String(r.bike ?? ''), s: String(r.s ?? ''), e: String(r.e ?? '') });
    added++;
  }
  return { rides: [...byId.values()].sort((a, b) => b.t - a.t), added };
}

/**
 * The bookmarklet runs on account.citibikenyc.com, signed in as you. It reads your ride
 * history through the same GraphQL endpoint the Citi Bike site uses, then hands the rides
 * to this site with postMessage (or the clipboard if the popup was blocked).
 * It only fetches rides this site doesn't already have.
 */
export function bookmarklet(site: string) {
  const src = `(async()=>{const SITE=${JSON.stringify(site)};if(location.host!=='account.citibikenyc.com'){location.href='https://account.citibikenyc.com/ride-history';return}
const box=document.createElement('div');box.style.cssText='position:fixed;z-index:2147483647;top:16px;right:16px;left:16px;max-width:420px;margin-left:auto;background:#0b3d91;color:#fff;padding:14px 18px;border-radius:14px;font:15px system-ui;box-shadow:0 8px 28px rgba(0,0,0,.3)';document.body.appendChild(box);const say=t=>box.textContent='Every Dock: '+t;
const gql=async(q,v)=>{for(let i=0;i<3;i++){try{const r=await fetch('/bikesharefe-gql',{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify({query:q,variables:v})});const j=await r.json();if(j.errors)throw new Error(j.errors[0].message);return j.data}catch(e){if(i==2)throw e;await new Promise(s=>setTimeout(s,800))}}};
let w=window.open(SITE+'/#sync','everydock'),known=new Set(),ok=false;
const ready=new Promise(res=>{const h=e=>{if(e.origin===SITE&&e.data&&e.data.type==='ed-ready'){known=new Set(e.data.known||[]);ok=true;removeEventListener('message',h);res()}};addEventListener('message',h);setTimeout(res,9000)});
try{say('connecting…');await ready;say('reading your ride list…');
const L='query L($s:String){me{rideHistory(startTimeMs:$s){hasMore rideHistoryList{rideId startTimeMs duration price{formatted} rideablePhotoUrl rideableName}}}}';
let cur,list=[],seen=new Set(),stop=false;
for(let g=0;g<500&&!stop;g++){const d=await gql(L,cur?{s:cur}:{});const h=d.me.rideHistory;const rs=h.rideHistoryList;let fresh=0;
for(const r of rs){if(seen.has(r.rideId))continue;if(known.has(r.rideId)){stop=true;break}seen.add(r.rideId);list.push(r);fresh++}
say('found '+list.length+' new rides…');if(!h.hasMore||!rs.length||!fresh)break;cur=rs[rs.length-1].startTimeMs}
const D='query D($id:String!){me{rideDetails(rideId:$id){startAddressStr endAddressStr}}}';const out=[];let i=0,n=0;
const work=async()=>{while(i<list.length){const r=list[i++];const d=(await gql(D,{id:r.rideId})).me.rideDetails;
out.push({id:r.rideId,t:+r.startTimeMs,min:Math.round(r.duration/6e3)/10,p:+(r.price&&r.price.formatted||'0').replace(/[^0-9.]/g,'')||0,eb:/cosmo|ebike|e-bike/i.test(r.rideablePhotoUrl||''),bike:r.rideableName||'',s:d.startAddressStr||'',e:d.endAddressStr||''});
if(++n%10==0)say('reading docks '+n+'/'+list.length+'…')}};
await Promise.all([work(),work(),work(),work()]);
const payload={type:'ed-rides',rides:out};
if(ok&&w&&!w.closed){w.postMessage(payload,SITE);say('done: '+out.length+' new rides sent ✓');try{w.focus()}catch(e){}}
else{try{await navigator.clipboard.writeText(JSON.stringify(payload));say('done. Copied '+out.length+' rides. Paste them on the Sync tab.')}catch(e){const t=document.createElement('textarea');t.value=JSON.stringify(payload);t.style.cssText='width:100%;height:120px;margin-top:8px;color:#000';say('done. Copy this and paste it on the Sync tab.');box.appendChild(t);t.select()}}
}catch(e){say('error: '+e.message+'. Make sure you are signed in.')}
setTimeout(()=>{if(/done:/.test(box.textContent))box.remove()},15000)})()`;
  return 'javascript:' + encodeURIComponent(src.replace(/\n/g, ''));
}
