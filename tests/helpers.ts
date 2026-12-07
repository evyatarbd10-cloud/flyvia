import type { Candle } from '../shared/types';
/** נתונים סינתטיים לבדיקות בלבד */
export function synth(n: number, sec: number, seed = 7, start = 2650): Candle[] {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out: Candle[] = [];
  let p = start, t = 1_790_000_000 - (1_790_000_000 % sec);
  for (let i = 0; i < n; i++) {
    const o = p;
    p = o + (rnd() - 0.5) * 3 * Math.sqrt(sec / 300) + Math.sin(i / 70) * 0.35;
    out.push({ time: t, open: o, high: Math.max(o, p) + rnd() * 1.2, low: Math.min(o, p) - rnd() * 1.2, close: p, volume: 10, complete: true });
    t += sec;
  }
  return out;
}
