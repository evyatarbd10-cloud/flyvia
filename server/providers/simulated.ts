/* ספק מדומה — לפיתוח ובדיקות בלבד (DATA_PROVIDER=simulated). הממשק מציג אזהרה בולטת שהנתונים אינם אמיתיים. */
import type { Candle, TF } from '../../shared/types';
import { TF_SEC } from '../../shared/types';
import type { Provider } from './types';

export function simulatedProvider(): Provider {
  let seed = 42;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const base: Candle[] = []; // נרות דקה
  const now = Math.floor(Date.now() / 1000);
  let p = 2650, t = now - (now % 60) - 60 * 60 * 24 * 90;
  while (t <= now) {
    const o = p;
    p = o + (rnd() - 0.5) * 1.4 + Math.sin(t / 9000) * 0.05;
    base.push({ time: t, open: o, high: Math.max(o, p) + rnd() * 0.5, low: Math.min(o, p) - rnd() * 0.5, close: p, volume: 1, complete: t + 60 <= now });
    t += 60;
  }
  const tickTo = (price: number, ts: number) => {
    const bucket = ts - (ts % 60);
    let lastC = base[base.length - 1];
    if (bucket > lastC.time) { lastC.complete = true; lastC = { time: bucket, open: lastC.close, high: price, low: price, close: price, volume: 0, complete: false }; base.push(lastC); }
    lastC.high = Math.max(lastC.high, price); lastC.low = Math.min(lastC.low, price); lastC.close = price; lastC.volume++;
  };
  return {
    name: 'simulated', instrument: 'XAU/USD (SIMULATED)', isProxy: false, simulated: true,
    async fetchCandles(tf: TF, count: number) {
      const sec = TF_SEC[tf], out: Candle[] = [];
      const nowS = Date.now() / 1000;
      for (const k of base) {
        const b = k.time - (k.time % sec);
        const l = out[out.length - 1];
        if (!l || l.time !== b) out.push({ ...k, time: b, complete: b + sec <= nowS });
        else { l.high = Math.max(l.high, k.high); l.low = Math.min(l.low, k.low); l.close = k.close; l.volume += k.volume; }
      }
      return out.slice(-count);
    },
    startTicks(onTick, onState) {
      onState({ connected: true, marketOpen: true, error: null });
      const iv = setInterval(() => {
        const lastP = base[base.length - 1].close;
        const mid = lastP + (rnd() - 0.5) * 0.6;
        const ts = Date.now() / 1000;
        tickTo(mid, Math.floor(ts));
        onTick({ time: ts, bid: mid - 0.15, ask: mid + 0.15, mid });
      }, 1000);
      return () => clearInterval(iv);
    },
  };
}
