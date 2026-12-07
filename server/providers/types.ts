import type { Candle, TF, Tick } from '../../shared/types';

export interface FeedState { connected: boolean; marketOpen?: boolean; error?: string | null; /** מקור המחיר התחלף — לטעון את כל הנרות מחדש */ reload?: boolean }

export interface ProviderInfo { instrument?: string; isProxy?: boolean; basis?: number | null; note?: string | null }

export interface Provider {
  name: 'oanda' | 'binance' | 'simulated' | 'twelvedata' | 'hybrid';
  /** מצב דינמי (ספק שיכול לעבור בין מקורות) */
  info?(): ProviderInfo;
  instrument: string;
  isProxy: boolean;
  simulated: boolean;
  /** מרווח משיכה בשניות (ברירת מחדל 5). ספק בלי זרם מחירים קובע כאן את קצב העדכון */
  pollSec?: number;
  /** האם יש מחירי Bid/Ask אמיתיים (ברירת מחדל: כן) */
  quotes?: boolean;
  /** למשוך רק נרות דקה ולבנות מהם את שאר טווחי הזמן (חוסך בקשות) */
  aggregate?: boolean;
  fetchCandles(tf: TF, count: number): Promise<Candle[]>;
  /** מתחיל זרם מחירים; מחזיר פונקציית עצירה */
  startTicks(onTick: (t: Tick) => void, onState: (s: FeedState) => void): () => void;
}

export async function fetchJSON(url: string, init: RequestInit = {}, ms = 10000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return await r.json();
  } finally { clearTimeout(t); }
}
