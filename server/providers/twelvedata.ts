/* Twelve Data — מחיר XAU/USD אמיתי דרך REST (ללא זרם בזמן אמת בתוכנית החינמית).
   כל בקשה עולה קרדיט אחד, ללא קשר למספר הנרות. בתוכנית החינמית: 8 לדקה, 800 ליום.
   לכן: היסטוריה נטענת פעם אחת לכל טווח זמן, ואחר כך נמשכים רק נרות דקה, שמהם השרת בונה את שאר הטווחים. */
import type { Candle, TF } from '../../shared/types';
import { fetchJSON, type Provider } from './types';

const INTERVAL: Record<TF, string> = { '1m': '1min', '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1day' };
const SEC: Record<TF, number> = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export function twelveDataProvider(apiKey: string, pollSec: number, base = 'https://api.twelvedata.com'): Provider {
  async function series(tf: TF, count: number, retry = true): Promise<Candle[]> {
    const url = `${base}/time_series?symbol=${encodeURIComponent('XAU/USD')}&interval=${INTERVAL[tf]}&outputsize=${Math.min(5000, Math.max(1, count))}&timezone=UTC&order=asc&apikey=${encodeURIComponent(apiKey)}`;
    const j = await fetchJSON(url, {}, 15000);
    if (j?.status === 'error') {
      if (j.code === 429 && retry) { await sleep(61000); return series(tf, count, false); } // מכסת דקה — ממתינים פעם אחת
      throw new Error(`Twelve Data ${j.code}: ${String(j.message || '').slice(0, 160)}`);
    }
    const now = Date.now() / 1000;
    const rows: Candle[] = (j?.values || []).map((v: any) => {
      const s = String(v.datetime);
      const time = Date.parse((s.length <= 10 ? s + 'T00:00:00' : s.replace(' ', 'T')) + 'Z') / 1000;
      return { time, open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: +(v.volume || 0), complete: time + SEC[tf] <= now };
    }).filter((c: Candle) => isFinite(c.time) && isFinite(c.close));
    rows.sort((a, b) => a.time - b.time);
    return rows;
  }
  return {
    name: 'twelvedata', instrument: 'XAU/USD', isProxy: false, simulated: false,
    pollSec, quotes: false, aggregate: true,
    fetchCandles: (tf, count) => series(tf, count),
    // אין זרם מחירים — MarketHub מפיק מחיר מכל משיכה
    startTicks(_onTick, onState) { onState({ connected: true }); return () => {}; }, // לא מוחקים שגיאת טעינה
  };
}
