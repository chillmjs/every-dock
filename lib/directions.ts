import type { Step } from './types';

const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const side = (m: string) => m.replace('slight ', '').replace('sharp ', '');

/** One plain-English instruction per routing step. Street names are returned separately so the UI can bold them. */
export function instruction(s: Step, dest: string): { text: string; street?: string } {
  const m = s.m;
  const street = s.n || undefined;
  switch (s.t) {
    case 'depart': return { text: `Head ${COMPASS[Math.round(((s.b ?? 0) % 360) / 45) % 8]}${street ? ' on' : ''}`, street };
    case 'arrive': return { text: `Arrive at ${dest}${m && m !== 'straight' ? ` (on your ${side(m)})` : ''}` };
    case 'turn': case 'end of road': case 'on ramp': case 'off ramp':
      if (m === 'straight') return { text: `Go straight${street ? ' onto' : ''}`, street };
      if (m === 'uturn') return { text: `Make a U-turn${street ? ' onto' : ''}`, street };
      return { text: `Turn ${m}${street ? ' onto' : ''}`, street };
    case 'fork': return { text: `Keep ${side(m) || 'straight'} at the fork${street ? ' onto' : ''}`, street };
    case 'merge': return { text: `Merge${m ? ' ' + side(m) : ''}${street ? ' onto' : ''}`, street };
    case 'roundabout': case 'rotary': return { text: `At the roundabout, take exit ${s.ex ?? 1}${street ? ' onto' : ''}`, street };
    case 'roundabout turn': return { text: `At the roundabout, turn ${m}${street ? ' onto' : ''}`, street };
    case 'exit roundabout': case 'exit rotary': return { text: `Exit the roundabout${street ? ' onto' : ''}`, street };
    case 'continue':
      if (m === 'uturn') return { text: `Make a U-turn${street ? ' onto' : ''}`, street };
      if (m && m !== 'straight') return { text: `Keep ${side(m)}${street ? ' onto' : ''}`, street };
      return { text: `Continue${street ? ' onto' : ''}`, street };
    default: return { text: `Continue${street ? ' onto' : ''}`, street };
  }
}

/** Fold "continue on the same street" steps into the one before them. */
export function tidySteps(steps: Step[]) {
  const out: Step[] = [];
  for (const s of steps) {
    const prev = out[out.length - 1];
    const sameStreet = prev && s.n === prev.n && (s.t === 'new name' || (s.t === 'continue' && (!s.m || s.m === 'straight')));
    if (sameStreet) { prev.d += s.d; continue; }
    if (s.d < 3 && s.t !== 'arrive' && s.t !== 'depart') continue;
    out.push({ ...s });
  }
  return out;
}
