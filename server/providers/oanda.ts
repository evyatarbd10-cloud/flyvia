/* OANDA v20 — מחיר XAU/USD אמיתי. דורש חשבון (חשבון דמו בחינם) ומפתח API.
   נרות: REST. מחיר חי: זרם pricing stream (NDJSON) עם heartbeat כל 5 שניות. */
import type { Candle, TF } from '../../shared/types';
import { config } from '../config';
import { fetchJSON, type Provider } from './types';

const GRAN: Record<TF, string> = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '30m': 'M30', '1h': 'H1', '4h': 'H4', '1d': 'D' };

export function oandaProvider(): Provider {
  const { token, accountId, env } = config.oanda;
  const rest = env === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
  const stream = env === 'live' ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com';
  const headers = { Authorization: `Bearer ${token}`, 'Accept-Datetime-Format': 'UNIX' };

  return {
    name: 'oanda', instrument: 'XAU/USD', isProxy: false, simulated: false,
    async fetchCandles(tf, count) {
      const j = await fetchJSON(`${rest}/v3/instruments/XAU_USD/candles?granularity=${GRAN[tf]}&count=${Math.min(count, 5000)}&price=M`, { headers });
      return (j.candles as any[]).map((k): Candle => ({
        time: Math.floor(Number(k.time)), open: +k.mid.o, high: +k.mid.h, low: +k.mid.l, close: +k.mid.c, volume: +k.volume, complete: !!k.complete,
      }));
    },
    startTicks(onTick, onState) {
      let stopped = false, ctl: AbortController | null = null, retry = 0;
      const run = async () => {
        while (!stopped) {
          ctl = new AbortController();
          let watchdog: NodeJS.Timeout | null = null;
          const kick = () => { if (watchdog) clearTimeout(watchdog); watchdog = setTimeout(() => ctl?.abort(), 20000); };
          try {
            kick();
            const r = await fetch(`${stream}/v3/accounts/${accountId}/pricing/stream?instruments=XAU_USD`, { headers, signal: ctl.signal });
            if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
            const reader = r.body.getReader(), dec = new TextDecoder();
            let buf = '';
            for (;;) {
              const { value, done } = await reader.read();
              if (done) throw new Error('stream ended');
              kick();
              buf += dec.decode(value, { stream: true });
              let nl;
              while ((nl = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
                if (!line) continue;
                const m = JSON.parse(line);
                retry = 0;
                if (m.type === 'HEARTBEAT') onState({ connected: true, error: null });
                else if (m.type === 'PRICE' && m.bids?.length && m.asks?.length) {
                  const bid = +m.bids[0].price, ask = +m.asks[0].price;
                  onState({ connected: true, marketOpen: m.tradeable !== false, error: null });
                  onTick({ time: Number(m.time), bid, ask, mid: (bid + ask) / 2 });
                }
              }
            }
          } catch (e: any) {
            if (stopped) return;
            onState({ connected: false, error: `OANDA: ${e?.message || e}` });
            await new Promise(r => setTimeout(r, Math.min(30000, 1000 * 2 ** retry++)));
          } finally { if (watchdog) clearTimeout(watchdog); }
        }
      };
      run();
      return () => { stopped = true; ctl?.abort(); };
    },
  };
}
