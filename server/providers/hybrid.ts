/* מחיר XAU/USD אמיתי בלי מפתח: ציטוט Bid/Ask ציבורי של Swissquote + נרות PAXG מ-Binance.
   Swissquote לא מספק היסטוריית נרות, ולכן הנרות הם PAXG מוזזים לפי הפער שנמדד בפועל (XAU − PAXG).
   המחיר החי (Bid/Ask) הוא XAU/USD אמיתי. אם Swissquote לא זמין — חוזרים ל-PAXG גולמי ומסמנים כקירוב. */
import type { Candle, TF, Tick } from '../../shared/types';
import { binanceProvider } from './binance';
import { fetchJSON, type FeedState, type Provider } from './types';

const SQ_URL = process.env.SWISSQUOTE_URL || 'https://forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD';
const PAXG_BOOK = process.env.BINANCE_BOOK_URL || 'https://data-api.binance.vision/api/v3/ticker/bookTicker?symbol=PAXGUSDT';
const SQ_EVERY_MS = 3000;
const SQ_DOWN_SEC = 90;      // אין ציטוט תקין 90 שניות ⇒ מעבר ל-PAXG
const QUOTE_OPEN_SEC = 180;  // ציטוט שלא זז 3 דקות ⇒ שוק הזהב סגור

export interface Quote { bid: number; ask: number; ts: number }

/** מפענח את תשובת Swissquote: מערך פלטפורמות, לכל אחת פרופילי מרווח. בוחר את המרווח הצר ביותר מהציטוט העדכני */
export function parseSwissquote(j: unknown): Quote | null {
  if (!Array.isArray(j)) return null;
  let best: Quote | null = null;
  for (const e of j) {
    const ts = Number(e?.ts);
    for (const p of Array.isArray(e?.spreadProfilePrices) ? e.spreadProfilePrices : []) {
      const bid = Number(p?.bid), ask = Number(p?.ask);
      if (!(bid > 0 && ask >= bid && ask - bid < bid * 0.01)) continue;
      const q = { bid, ask, ts: isFinite(ts) && ts > 0 ? ts / 1000 : Date.now() / 1000 };
      if (!best || q.ts > best.ts + 1 || (Math.abs(q.ts - best.ts) <= 1 && q.ask - q.bid < best.ask - best.bid)) best = q;
    }
  }
  return best;
}

/** שעות שבהן שוק הזהב סגור (סוף שבוע, לפי UTC, שמרני): שישי 22:00 עד ראשון 23:00 */
export function xauClosedAt(t: number, tf: TF) {
  const d = new Date(t * 1000), day = d.getUTCDay(), h = d.getUTCHours();
  if (tf === '1d') return day === 6 || day === 0;
  return (day === 5 && h >= 22) || day === 6 || (day === 0 && h < 23);
}

export function hybridProvider(): Provider {
  const pax = binanceProvider();
  let quote: Quote | null = null;
  let lastSqOk = 0, sqError = '';
  let paxMid = 0, paxTime = 0;
  let basis: number | null = null;
  let mode: 'xau' | 'proxy' = 'proxy';
  const now = () => Date.now() / 1000;

  async function pollSq() {
    try {
      const j = await fetchJSON(SQ_URL, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (GOLD AI)' } }, 8000);
      const q = parseSwissquote(j);
      if (!q) throw new Error('פורמט לא צפוי: ' + JSON.stringify(j).slice(0, 140));
      quote = q; lastSqOk = now(); sqError = '';
    } catch (e: any) { sqError = `Swissquote: ${e?.message || e}`; }
  }
  /** הפער נמדד רק כששני המחירים טריים ושוק הזהב פתוח; ממוצע נע (~דקה) כדי לסנן רעש */
  function measure() {
    if (!quote || now() - lastSqOk > 10 || now() - quote.ts > QUOTE_OPEN_SEC || !paxMid || now() - paxTime > 10) return;
    const sample = (quote.bid + quote.ask) / 2 - paxMid;
    basis = basis === null ? sample : basis + 0.05 * (sample - basis);
  }

  let ready: Promise<void> | null = null;
  const init = () => ready ??= (async () => {
    await pollSq();
    try { const b = await fetchJSON(PAXG_BOOK); paxMid = (+b.bidPrice + +b.askPrice) / 2; paxTime = now(); } catch { /* הזרם ישלים */ }
    measure();
    if (basis !== null) mode = 'xau';
  })();

  const adjust = (rows: Candle[], tf: TF) => {
    if (mode !== 'xau' || basis === null) return rows;
    const b = basis;
    return rows.filter(k => !xauClosedAt(k.time, tf))
      .map(k => ({ ...k, open: k.open + b, high: k.high + b, low: k.low + b, close: k.close + b }));
  };

  return {
    name: 'hybrid', instrument: 'XAU/USD', isProxy: false, simulated: false,
    info: () => mode === 'xau'
      ? { instrument: 'XAU/USD', isProxy: false, basis, note: null }
      : { instrument: 'PAXG/USDT', isProxy: true, basis: null, note: sqError || null },
    async fetchCandles(tf, count) {
      await init();
      return adjust(await pax.fetchCandles(tf, Math.min(1000, count + (mode === 'xau' && count > 10 ? 200 : 0))), tf).slice(-count);
    },
    startTicks(onTick, onState) {
      let stopped = false, timer: NodeJS.Timeout | null = null;
      const emitXau = () => {
        if (!quote) return;
        const open = now() - quote.ts < QUOTE_OPEN_SEC && !xauClosedAt(now(), '1m');
        onState({ connected: true, marketOpen: open });
        if (open) onTick({ time: Math.min(now(), quote.ts), bid: quote.bid, ask: quote.ask, mid: (quote.bid + quote.ask) / 2 });
      };
      const stopPax = pax.startTicks((t: Tick) => {
        paxMid = t.mid; paxTime = t.time;
        if (mode === 'proxy') onTick(t);
      }, (s: FeedState) => {
        if (mode === 'proxy' || !s.connected) onState(s); // בלי Binance אין נרות — מדווחים גם במצב XAU
        else onState({ connected: true });
      });
      const loop = async () => {
        if (stopped) return;
        await pollSq();
        measure();
        const sqUp = now() - lastSqOk < SQ_DOWN_SEC;
        if (mode === 'xau' && !sqUp) { mode = 'proxy'; onState({ connected: true, marketOpen: true, reload: true }); }
        else if (mode === 'proxy' && sqUp && basis !== null) { mode = 'xau'; onState({ connected: true, reload: true }); }
        if (mode === 'xau') emitXau();
        timer = setTimeout(loop, SQ_EVERY_MS);
      };
      timer = setTimeout(loop, SQ_EVERY_MS);
      return () => { stopped = true; if (timer) clearTimeout(timer); stopPax(); };
    },
  };
}
