import type { Candle, TF, Tick } from '../../shared/types';

export interface FeedState { connected: boolean; marketOpen?: boolean; error?: string | null }

export interface Provider {
  name: 'oanda' | 'binance' | 'simulated';
  instrument: string;
  isProxy: boolean;
  simulated: boolean;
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
