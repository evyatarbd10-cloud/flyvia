/* MarketHub — מקור האמת של השרת: נרות לכל טווחי הזמן, מחיר חי, מצב חיבור וניתוח טכני.
   נרות מתעדכנים מה-API כל pollSec שניות (סמכותי), והמחיר החי מעדכן את הנר הפתוח בין לבין.
   ספק aggregate (Twelve Data): נמשכים רק נרות דקה, ושאר הטווחים נבנים מהם בשרת. */
import { EventEmitter } from 'node:events';
import { analyze } from '../shared/analysis';
import type { Analysis, Candle, ProviderStatus, TF, Tick } from '../shared/types';
import { TFS, TF_SEC } from '../shared/types';
import type { Provider } from './providers/types';

const HISTORY: Record<TF, number> = { '1m': 1000, '5m': 1000, '15m': 1000, '30m': 1000, '1h': 1000, '4h': 1000, '1d': 500 };
const CLOSED_AFTER_SEC = 10 * 60;   // ספק aggregate: אין נר דקה חדש 10 דקות ⇒ השוק סגור
const CLOSED_POLL_SEC = 10 * 60;    // כשהשוק סגור בודקים רק כל 10 דקות (חוסך מכסה)

export class MarketHub extends EventEmitter {
  candles = {} as Record<TF, Candle[]>;
  analyses: Partial<Record<TF, Analysis>> = {};
  tick: Tick | null = null;
  private feed = { connected: false, marketOpen: true, error: null as string | null };
  private lastPollOk = 0;
  private lastCandleUpdate: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  readonly pollSec: number;
  readonly staleSec: number;
  private stopTicks: (() => void) | null = null;

  constructor(public provider: Provider) {
    super(); this.setMaxListeners(50);
    this.pollSec = provider.pollSec ?? 5;
    this.staleSec = Math.max(30, this.pollSec * 2.5 + 10);
  }

  /** גיל מקסימלי של מחיר כדי שייחשב "חי" (לפקודות דמו) */
  maxPriceAge() { return this.provider.pollSec ? this.pollSec * 1.5 + 10 : 15; }

  status(): ProviderStatus {
    const now = Date.now() / 1000;
    const pollFresh = now - this.lastPollOk < (this.feed.marketOpen ? this.staleSec : CLOSED_POLL_SEC * 2.5);
    const info = this.provider.info?.() ?? {};
    const instrument = info.instrument ?? this.provider.instrument;
    return {
      provider: this.provider.name,
      instrument,
      isProxy: info.isProxy ?? this.provider.isProxy,
      basis: info.basis ?? null,
      note: info.note ?? null,
      feed: `${this.provider.name}|${instrument}`,
      simulated: this.provider.simulated,
      pollSec: this.provider.pollSec ?? null,
      quotes: this.provider.quotes !== false,
      connected: this.feed.connected && pollFresh,
      marketOpen: this.feed.marketOpen,
      lastTick: this.tick?.time ?? null,
      lastCandleUpdate: this.lastCandleUpdate,
      error: this.feed.error || (!pollFresh && this.lastPollOk ? `נתוני הנרות לא התעדכנו יותר מ-${Math.round(this.staleSec)} שניות` : null),
    };
  }

  /** האם מותר לייצר איתותים וליצור עסקאות דמו כרגע */
  isLive() { const s = this.status(); return s.connected && s.marketOpen; }

  async start() {
    for (const tf of TFS) await this.loadFull(tf);
    if (TFS.some(tf => this.candles[tf]?.length)) this.lastPollOk = Date.now() / 1000; // רק אם באמת התקבלו נתונים
    this.stopTicks = this.provider.startTicks(t => this.onTick(t), s => {
      const before = JSON.stringify(this.status());
      this.feed.connected = s.connected;
      if (s.marketOpen !== undefined) this.feed.marketOpen = s.marketOpen;
      if (s.error !== undefined) this.feed.error = s.error;
      if (s.reload) this.reloadAll();
      if (JSON.stringify(this.status()) !== before) this.emit('status', this.status());
    });
    if (this.provider.aggregate) this.publishPolledTick();
    const loop = async () => {
      await this.poll().catch(() => {});
      const next = this.provider.aggregate && !this.feed.marketOpen ? CLOSED_POLL_SEC : this.pollSec;
      this.timer = setTimeout(loop, next * 1000);
    };
    this.timer = setTimeout(loop, this.pollSec * 1000);
    setInterval(() => this.emit('status', this.status()), 10000); // גם זיהוי של נתונים ישנים
  }

  /** מקור המחיר התחלף (למשל XAU ⇄ PAXG): טוענים הכול מחדש ומודיעים, כדי שתחזיות ופוזיציות מהמקור הקודם לא ייבדקו מול המחירים החדשים */
  private reloading = false;
  private async reloadAll() {
    if (this.reloading) return;
    this.reloading = true;
    try {
      this.tick = null;
      for (const tf of TFS) await this.loadFull(tf);
      this.emit('feed', this.status().feed);
      this.emit('status', this.status());
    } finally { this.reloading = false; }
  }

  stop() { if (this.timer) clearTimeout(this.timer); this.stopTicks?.(); }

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
    if (this.provider.aggregate) return this.pollAggregate();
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

  /** משיכה אחת של נרות דקה (קרדיט אחד), ובניית כל שאר הטווחים מהם */
  private async pollAggregate() {
    const m1 = this.candles['1m'];
    const lastT = m1?.length ? m1[m1.length - 1].time : 0;
    const need = lastT ? Math.ceil((Date.now() / 1000 - lastT) / 60) + 3 : 1000; // מכסה גם פערים ארוכים — באותו מחיר
    try {
      // טווח שלא נטען בהפעלה (למשל בגלל מכסה) — טוען מחדש, אחד בכל משיכה
      const missing = TFS.find(tf => !this.candles[tf]?.length);
      if (missing && missing !== '1m') await this.loadFull(missing);
      const fresh = await this.provider.fetchCandles('1m', need);
      this.merge('1m', fresh, false);
      for (const tf of TFS) if (tf !== '1m') this.rollup(tf);
      this.lastPollOk = Date.now() / 1000;
      const newest = this.candles['1m'].at(-1);
      this.feed.marketOpen = !!newest && Date.now() / 1000 - newest.time < CLOSED_AFTER_SEC;
      this.feed.connected = true;
      this.feed.error = null;
      this.publishPolledTick();
    } catch (e: any) {
      this.feed.connected = false;
      this.feed.error = `${this.provider.name}: ${e?.message || e}`;
    }
    this.emit('status', this.status());
  }

  /** בלי זרם מחירים: המחיר החי הוא סגירת נר הדקה האחרון, בזמן המשיכה */
  private publishPolledTick() {
    const k = this.candles['1m']?.at(-1);
    if (!k) return;
    this.tick = { time: Date.now() / 1000, bid: k.close, ask: k.close, mid: k.close };
    this.emit('tick', this.tick);
  }

  /** בונה את הנרות האחרונים של טווח זמן מנרות הדקה, מיושר לנרות ההיסטוריה של הספק */
  private rollup(tf: TF) {
    const arr = this.candles[tf], m1 = this.candles['1m'];
    if (!arr?.length || !m1?.length) return;
    const S = TF_SEC[tf];
    const from = arr[arr.length - 1].time;
    const off = ((from % S) + S) % S;
    const buckets = new Map<number, Candle>();
    for (const k of m1) {
      if (k.time < from) continue;
      const b = Math.floor((k.time - off) / S) * S + off;
      const c = buckets.get(b);
      if (!c) buckets.set(b, { ...k, time: b, complete: false });
      else { c.high = Math.max(c.high, k.high); c.low = Math.min(c.low, k.low); c.close = k.close; c.volume += k.volume; }
    }
    const now = Date.now() / 1000;
    const fresh = [...buckets.values()].sort((a, b) => a.time - b.time).map(c => {
      const ex = arr.find(x => x.time === c.time);
      // נר קיים עשוי לכלול נתונים מלפני חלון נרות הדקה — משלבים במקום לדרוס
      if (ex) { c.open = ex.open; c.high = Math.max(ex.high, c.high); c.low = Math.min(ex.low, c.low); }
      c.complete = now >= c.time + S;
      return c;
    });
    this.merge(tf, fresh, false);
  }

  private merge(tf: TF, fresh: Candle[], gapReload = true) {
    const arr = this.candles[tf];
    if (!arr?.length) { if (gapReload) this.loadFull(tf); else if (fresh.length) { this.candles[tf] = fresh; this.lastCandleUpdate = Date.now() / 1000; this.recompute(tf); } return; }
    let closed = false;
    for (const k of fresh) {
      const lastC = arr[arr.length - 1];
      if (gapReload && k.time > lastC.time + TF_SEC[tf] * 2 && tf !== '1d' && tf !== '4h') { this.loadFull(tf); return; } // חור בנתונים
      const i = arr.findIndex(x => x.time === k.time);
      if (i >= 0) {
        if (!arr[i].complete && k.complete) { closed = true; this.emit('closed', tf, k); }
        arr[i] = k;
      } else if (k.time > lastC.time) {
        if (!lastC.complete) { lastC.complete = true; closed = true; this.emit('closed', tf, lastC); }
        arr.push(k);
        if (k.complete) { closed = true; this.emit('closed', tf, k); }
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
