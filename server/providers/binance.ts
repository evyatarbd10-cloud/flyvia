/* Binance — PAXG/USDT כמחיר חלופי (proxy) לזהב, בלי מפתח. PAXG מגובה באונקיית זהב, אבל זה לא XAU/USD. */
import WebSocket from 'ws';
import type { Candle } from '../../shared/types';
import { fetchJSON, type Provider } from './types';

// כתובות ניתנות לעקיפה רק לבדיקות
const REST = process.env.BINANCE_REST_URL || 'https://data-api.binance.vision/api/v3/klines';
const WS = process.env.BINANCE_WS_URL || 'wss://data-stream.binance.vision/stream?streams=paxgusdt@bookTicker/paxgusdt@kline_1m';

export function binanceProvider(): Provider {
  return {
    name: 'binance', instrument: 'PAXG/USDT', isProxy: true, simulated: false,
    async fetchCandles(tf, count) {
      const rows = await fetchJSON(`${REST}?symbol=PAXGUSDT&interval=${tf}&limit=${Math.min(count, 1000)}`);
      const now = Date.now();
      return (rows as any[]).map((r): Candle => ({
        time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5], complete: r[6] < now,
      }));
    },
    startTicks(onTick, onState) {
      let ws: WebSocket | null = null, stopped = false, retry = 0, watchdog: NodeJS.Timeout | null = null;
      let bid = 0, ask = 0;
      const kick = () => { if (watchdog) clearTimeout(watchdog); watchdog = setTimeout(() => ws?.terminate(), 30000); };
      const open = () => {
        ws = new WebSocket(WS);
        ws.on('open', () => { retry = 0; kick(); onState({ connected: true, marketOpen: true, error: null }); });
        ws.on('message', raw => {
          kick();
          const m = JSON.parse(String(raw));
          const d = m.data;
          if (!d) return;
          if (m.stream.endsWith('bookTicker')) { bid = +d.b; ask = +d.a; }
          else if (d.k && !bid) { bid = ask = +d.k.c; }
          if (bid && ask) onTick({ time: Date.now() / 1000, bid, ask, mid: (bid + ask) / 2 });
        });
        ws.on('close', () => {
          if (watchdog) clearTimeout(watchdog);
          if (stopped) return;
          onState({ connected: false, error: 'Binance: החיבור נותק' });
          setTimeout(open, Math.min(30000, 1000 * 2 ** retry++));
        });
        ws.on('error', () => { /* close יטפל */ });
      };
      open();
      return () => { stopped = true; ws?.close(); };
    },
  };
}
