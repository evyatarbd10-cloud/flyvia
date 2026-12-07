/* MarketHub — מקור האמת של השרת: נרות לכל טווחי הזמן, מחיר חי, מצב חיבור וניתוח טכני.
   נרות מתעדכנים מה-API כל 5 שניות (סמכותי), והמחיר החי מעדכן את הנר הפתוח בין לבין. */
import { EventEmitter } from 'node:events';
import { analyze } from '../shared/analysis';
import type { Analysis, Candle, ProviderStatus, TF, Tick } from '../shared/types';
import { TFS, TF_SEC } from '../shared/types';
import type { Provider } from './providers/types';

const HISTORY: Record<TF, number> = { '1m': 1000, '5m': 1000, '15m': 1000, '30m': 1000, '1h': 1000, '4h': 1000, '1d': 500 };
const STALE_SEC = 30;

export class MarketHub extends EventEmitter {
  candles = {} as Record<TF, Candle[]>;
  analyses: Partial<Record<TF, Analysis>> = {};
  tick: Tick | null = null;
  private feed = { connected: false, marketOpen: true, error: null as string | null };
  private lastPollOk = 0;
  private lastCandleUpdate: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopTicks: (() => void) | null = null;

  constructor(public provider: Provider) { super(); this.setMaxListeners(50); }

  status(): ProviderStatus {
    const now = Date.now() / 1000;
    const pollFresh = now - this.lastPollOk < STALE_SEC;
    return {
      provider: this.provider.name,
      instrument: this.provider.instrument,
      isProxy: this.provider.isProxy,
      simulated: this.provider.simulated,
      connected: this.feed.connected && pollFresh,
      marketOpen: this.feed.marketOpen,
      lastTick: this.tick?.time ?? null,
      lastCandleUpdate: this.lastCandleUpdate,
      error: this.feed.error || (!pollFresh && this.lastPollOk ? 'נתוני הנרות לא התעדכנו יותר מ-30 שניות' : null),
    };
  }

  /** האם מותר לייצר איתותים וליצור עסקאות דמו כרגע */
  isLive() { const s = this.status(); return s.connected && s.marketOpen; }

  async start() {
    for (const tf of TFS) await this.loadFull(tf);
    this.lastPollOk = Date.now() / 1000;
    this.stopTicks = this.provider.startTicks(t => this.onTick(t), s => {
      const before = JSON.stringify(this.status());
      this.feed.connected = s.connected;
      if (s.marketOpen !== undefined) this.feed.marketOpen = s.marketOpen;
      if (s.error !== undefined) this.feed.error = s.error;
      if (JSON.stringify(this.status()) !== before) this.emit('status', this.status());
    });
    this.timer = setInterval(() => this.poll(), 5000);
    setInterval(() => this.emit('status', this.status()), 10000); // גם זיהוי של נתונים ישנים
  }

  stop() { if (this.timer) clearInterval(this.timer); this.stopTicks?.(); }

  private async loadFull(tf: TF) {
    try {
      this.candles[tf] = await this.provider.fetchCandles(tf, HISTORY[tf]);
      this.lastCandleUpdate = Date.now() / 1000;
      this.recompute(tf);
    } catch (e: any) {
      this.candles[tf] = this.candles[tf] || [];
      this.feed.error = `${this.provider.name}: ${e?.message || e}`;
      this.emit('status', this.status());
    }
  }

  private recompute(tf: TF) {
    const a = analyze(this.candles[tf], tf);
    if (a) { this.analyses[tf] = a; this.emit('analysis', tf, a); }
  }

  private async poll() {
    let ok = true;
    for (const tf of TFS) {
      try {
        const fresh = await this.provider.fetchCandles(tf, 3);
        this.merge(tf, fresh);
      } catch (e: any) {
        ok = false;
        this.feed.error = `${this.provider.name}: ${e?.message || e}`;
      }
    }
    if (ok) { this.lastPollOk = Date.now() / 1000; if (this.feed.connected) this.feed.error = null; }
    this.emit('status', this.status());
  }

  private merge(tf: TF, fresh: Candle[]) {
    const arr = this.candles[tf];
    if (!arr?.length) { this.loadFull(tf); return; }
    let closed = false;
    for (const k of fresh) {
      const lastC = arr[arr.length - 1];
      if (k.time > lastC.time + TF_SEC[tf] * 2 && tf !== '1d' && tf !== '4h') { this.loadFull(tf); return; } // חור בנתונים
      const i = arr.findIndex(x => x.time === k.time);
      if (i >= 0) {
        if (!arr[i].complete && k.complete) closed = true;
        arr[i] = k;
      } else if (k.time > lastC.time) {
        if (!lastC.complete) { lastC.complete = true; closed = true; }
        arr.push(k);
        if (arr.length > HISTORY[tf] + 200) arr.splice(0, arr.length - HISTORY[tf]);
      }
      this.emit('candle', tf, arr[arr.length - 1]);
    }
    this.lastCandleUpdate = Date.now() / 1000;
    if (closed) this.recompute(tf);
  }

  private onTick(t: Tick) {
    this.tick = t;
    for (const tf of TFS) {
      const arr = this.candles[tf];
      const lastC = arr?.[arr.length - 1];
      if (!lastC || lastC.complete || t.time >= lastC.time + TF_SEC[tf]) continue;
      lastC.close = t.mid;
      lastC.high = Math.max(lastC.high, t.mid);
      lastC.low = Math.min(lastC.low, t.mid);
    }
    this.emit('tick', t);
  }
}
