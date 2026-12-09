/* היסטוריית נרות למחקר: PAXG/USDT מ-Binance (ציבורי, בלי מפתח), בלי שעות שבהן שוק הזהב סגור.
   PAXG הוא קירוב ל-XAU/USD: הפער כמעט קבוע (~20$), כך שתבניות המחיר ויחידות ה-R זהות; העלויות מחושבות בנפרד.
   במצב simulated — נתונים סינתטיים, מסומנים ככאלה בכל מקום בממשק. */
import type { Candle } from '../../shared/types';
import { xauClosedAt } from '../providers/hybrid';
import { config } from '../config';

const REST = process.env.BINANCE_REST_URL || 'https://data-api.binance.vision/api/v3/klines';
export type ResearchTf = '5m' | '15m' | '1h';
const SEC: Record<ResearchTf, number> = { '5m': 300, '15m': 900, '1h': 3600 };

export interface History { tf: ResearchTf; source: 'binance-paxg' | 'simulated'; candles: Candle[]; updatedAt: number; error: string | null }
const cache: Partial<Record<ResearchTf, History>> = {};

async function getJSON(url: string) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); }
  finally { clearTimeout(t); }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function fetchRange(tf: ResearchTf, fromSec: number): Promise<Candle[]> {
  const out: Candle[] = [];
  let start = fromSec * 1000;
  const now = Date.now();
  for (let guard = 0; guard < 200; guard++) {
    const rows = await getJSON(`${REST}?symbol=PAXGUSDT&interval=${tf}&startTime=${start}&limit=1000`) as any[];
    if (!rows.length) break;
    for (const r of rows) if (r[6] < now) out.push({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5], complete: true });
    const lastOpen = rows[rows.length - 1][0];
    if (rows.length < 1000 || lastOpen + SEC[tf] * 1000 >= now) break;
    start = lastOpen + SEC[tf] * 1000;
    await sleep(200);
  }
  return out;
}

/** נתונים סינתטיים — רק למצב פיתוח (DATA_PROVIDER=simulated) */
function synthetic(tf: ResearchTf, days: number): Candle[] {
  const sec = SEC[tf], n = Math.floor(days * 86400 / sec);
  let s = 12345; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  let p = 2400, t = Math.floor(Date.now() / 1000 / sec) * sec - n * sec;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++, t += sec) {
    const o = p; p = o + (rnd() - 0.5) * 4 * Math.sqrt(sec / 900) + Math.sin(i / 90) * 0.3;
    out.push({ time: t, open: o, high: Math.max(o, p) + rnd() * 1.5, low: Math.min(o, p) - rnd() * 1.5, close: p, volume: 1, complete: true });
  }
  return out;
}

export async function loadHistory(tf: ResearchTf): Promise<History> {
  const days = tf === '5m' ? config.research.days5m : tf === '15m' ? config.research.days15m : config.research.days1h;
  const prev = cache[tf];
  if (config.research.dataSource === 'simulated') {
    const h: History = { tf, source: 'simulated', candles: synthetic(tf, days), updatedAt: Date.now() / 1000, error: null };
    return (cache[tf] = h);
  }
  try {
    const from = prev?.candles.length ? prev.candles[prev.candles.length - 1].time + SEC[tf] : Math.floor(Date.now() / 1000) - days * 86400;
    const fresh = (await fetchRange(tf, from)).filter(k => !xauClosedAt(k.time, tf));
    const cutoff = Date.now() / 1000 - days * 86400;
    const merged = [...(prev?.candles || []), ...fresh].filter(k => k.time >= cutoff);
    const h: History = { tf, source: 'binance-paxg', candles: merged, updatedAt: Date.now() / 1000, error: null };
    return (cache[tf] = h);
  } catch (e: any) {
    const h: History = { tf, source: 'binance-paxg', candles: prev?.candles || [], updatedAt: prev?.updatedAt || 0, error: `Binance: ${e?.message || e}` };
    return (cache[tf] = h);
  }
}
export const historyInfo = () => (['5m', '15m', '1h'] as const).map(tf => { const h = cache[tf]; return { tf, source: h?.source ?? null, bars: h?.candles.length ?? 0, from: h?.candles[0]?.time ?? null, to: h?.candles.at(-1)?.time ?? null, error: h?.error ?? null }; });
