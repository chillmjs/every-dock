'use client';
import { useCallback, useEffect, useState } from 'react';
import { readLS, writeLS } from './storage';

export type ThemePref = 'system' | 'light' | 'dark';

/** Runs before first paint (inlined in <head>) so there's no flash of the wrong theme. */
export const THEME_BOOT = `try{var p=JSON.parse(localStorage.getItem('ed_theme')||'"system"');var d=p==='dark'||(p!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.dataset.theme=d?'dark':'light';r.style.colorScheme=d?'dark':'light'}catch(e){}`;

/** Light, dark, or follow the device. The choice is saved on this device. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePref>('system');
  const [dark, setDark] = useState(false);
  useEffect(() => { setPref(readLS<ThemePref>('theme', 'system')); }, []);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const d = pref === 'dark' || (pref === 'system' && mq.matches);
      setDark(d);
      const r = document.documentElement;
      r.dataset.theme = d ? 'dark' : 'light';
      r.style.colorScheme = d ? 'dark' : 'light';
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [pref]);
  const cycle = useCallback(() => {
    const next: ThemePref = pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system';
    setPref(next); writeLS('theme', next);
    return next;
  }, [pref]);
  return { pref, dark, cycle };
}
