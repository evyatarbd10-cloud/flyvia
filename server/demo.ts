/* חשבון דמו — כסף וירטואלי בלבד. אין שום חיבור לכסף אמיתי.
   כל פעולה נשמרת כאירוע append-only; מצב החשבון מחושב מחדש מהאירועים, כך שאי אפשר "לתקן" עסקה בדיעבד. */
import { EventEmitter } from 'node:events';
import type { Candle, Forecast, Horizon, StoredForecast } from '../shared/types';
import { config } from './config';
import { DEFAULT_SPEC, pnlUsd } from '../shared/risk';
import type { MarketHub } from './market';
import type { Forecaster } from './forecaster';
import { newId, store } from './store';

export interface Settings {
  maxRiskPct: number; dailyLossPct: number; maxTradesPerDay: number;
  commissionPerLot: number; slippage: number; contractSize: number;
}
export const DEFAULT_SETTINGS: Settings = { maxRiskPct: 1, dailyLossPct: 3, maxTradesPerDay: 5, commissionPerLot: 7, slippage: 0.05, contractSize: DEFAULT_SPEC.contractSize };

export interface Position {
  id: string; side: 'buy' | 'sell'; lots: number; entry: number; sl: number; tp: number | null;
  openedAt: number; reason: string; horizon: Horizon | null; supporting: string[]; forecastDirection: string | null; commission: number;
  /** מקור המחירים בזמן הפתיחה */ feed?: string;
}
export interface ClosedTrade extends Position { exit: number; closedAt: number; closeReason: 'sl' | 'tp' | 'manual' | 'feed' | 'sync'; pnl: number }
/** חשבון הדמו האוטומטי: כל עסקה שהמערכת שולחת נפתחת בו בזמן אמת */
export const AUTO = 'auto';

interface Account {
  id: string; clientId: string; createdAt: number; initial: number; settings: Settings;
  positions: Position[]; closed: ClosedTrade[]; rejected: { time: number; reason: string; p?: Record<string, number | string> }[];
}

type Ev = { type: 'account_open'; accountId: string; initial: number }
  | { type: 'settings'; accountId: string; settings: Settings }
  | { type: 'order_open'; accountId: string; position: Position }
  | { type: 'order_close'; accountId: string; positionId: string; exit: number; closedAt: number; closeReason: ClosedTrade['closeReason']; pnl: number }
  | { type: 'order_rejected'; accountId: string; reason: string; time: number; p?: Record<string, number | string> }
  | { type: 'order_modify'; accountId: string; positionId: string; sl: number; time: number };

const dayKey = (t: number) => Math.floor(t / 86400);
const r2 = (v: number) => Math.round(v * 100) / 100;

export class DemoService extends EventEmitter {
  private accounts = new Map<string, Account>(); // לפי clientId — החשבון הפעיל

  constructor(private hub: MarketHub, private forecaster: Forecaster) { super(); }

  async init() {
    for (const r of await store.load('demo_events')) if (r.client_id !== 'research' && r.client_id !== 'stf' && r.client_id !== 'lease') this.apply(r.client_id as string, r.payload as Ev, r.created_at);
    // התחלה מחדש: חשבון הדמו האוטומטי שנפתח לפני config.epoch מוחלף בחשבון חדש של $10,000 (האירועים הישנים נשמרים)
    const old = this.accounts.get(AUTO);
    if (old && old.createdAt < config.epoch) await this.reset(AUTO);
    if (config.autoDemo.enabled) await this.autoAccount();
    this.hub.on('tick', () => this.checkStops());
    // גם בין עדכוני מחיר: נר דקה שנגע ב-SL/TP (חשוב לספק שמתעדכן כל כמה דקות)
    this.hub.on('closed', (tf: string, k: Candle) => { if (tf === '1m') this.checkCandle(k); });
    this.hub.on('feed', () => this.voidOtherFeed());
    await this.voidOtherFeed();
  }

  /** פוזיציה שנפתחה במקור מחירים אחר (למשל PAXG ואז מעבר ל-XAU, הפרש ~20$) — נסגרת במחיר הכניסה, בלי רווח/הפסד ובלי עמלה */
  private async voidOtherFeed() {
    const feed = this.hub.status().feed;
    for (const a of this.accounts.values())
      for (const p of [...a.positions])
        if (p.feed && p.feed !== feed)
          await this.record(a.clientId, { type: 'order_close', accountId: a.id, positionId: p.id, exit: p.entry, closedAt: Date.now() / 1000, closeReason: 'feed', pnl: 0 });
  }

  private apply(clientId: string, e: Ev, createdAt: string) {
    if (e.type === 'account_open') {
      this.accounts.set(clientId, { id: e.accountId, clientId, createdAt: Date.parse(createdAt) / 1000, initial: e.initial, settings: { ...DEFAULT_SETTINGS }, positions: [], closed: [], rejected: [] });
      return;
    }
    const a = this.accounts.get(clientId);
    if (!a || a.id !== e.accountId) return;
    if (e.type === 'settings') a.settings = e.settings;
    else if (e.type === 'order_open') a.positions.push(e.position);
    else if (e.type === 'order_rejected') a.rejected.push({ time: e.time, reason: e.reason, p: e.p });
    else if (e.type === 'order_modify') { const p = a.positions.find(x => x.id === e.positionId); if (p) p.sl = e.sl; }
    else if (e.type === 'order_close') {
      const i = a.positions.findIndex(p => p.id === e.positionId);
      if (i < 0) return;
      const [p] = a.positions.splice(i, 1);
      a.closed.push({ ...p, exit: e.exit, closedAt: e.closedAt, closeReason: e.closeReason, pnl: e.pnl });
    }
  }

  private async record(clientId: string, e: Ev) {
    const row = { id: newId(), created_at: new Date().toISOString(), client_id: clientId, payload: e };
    await store.append('demo_events', row);
    this.apply(clientId, e, row.created_at);
    this.emit('changed', clientId);
  }

  async account(clientId: string) {
    if (!this.accounts.has(clientId)) await this.record(clientId, { type: 'account_open', accountId: newId(), initial: 10000 });
    return this.accounts.get(clientId)!;
  }

  private floating(a: Account) {
    const t = this.hub.tick;
    if (!t) return 0;
    return a.positions.reduce((s, p) => s + pnlUsd(p.side === 'buy' ? 1 : -1, p.entry, p.side === 'buy' ? t.bid : t.ask, p.lots, a.settings.contractSize), 0);
  }

  private today(a: Account) {
    const d = dayKey(Date.now() / 1000);
    const closedToday = a.closed.filter(c => dayKey(c.closedAt) === d);
    const opened = [...a.positions, ...a.closed].filter(p => dayKey(p.openedAt) === d).length;
    const realized = closedToday.reduce((s, c) => s + c.pnl, 0);
    const balance = a.initial + a.closed.reduce((s, c) => s + c.pnl, 0);
    const startBalance = balance - realized;
    return { opened, realized, startBalance, lossLimitHit: -realized >= startBalance * a.settings.dailyLossPct / 100, tradesLimitHit: opened >= a.settings.maxTradesPerDay };
  }

  async summary(clientId: string) {
    const a = await this.account(clientId);
    const balance = a.initial + a.closed.reduce((s, c) => s + c.pnl, 0);
    const floating = this.floating(a);
    const t = this.hub.tick;
    return {
      accountId: a.id, createdAt: a.createdAt, initial: a.initial, settings: a.settings,
      balance: r2(balance), equity: r2(balance + floating), floating: r2(floating),
      positions: a.positions.map(p => ({ ...p, pnl: t ? r2(pnlUsd(p.side === 'buy' ? 1 : -1, p.entry, p.side === 'buy' ? t.bid : t.ask, p.lots, a.settings.contractSize)) : null })),
      today: this.today(a),
      rejected: a.rejected.slice(-10).reverse(),
    };
  }

  async journal(clientId: string) {
    const a = await this.account(clientId);
    const group = (keyFn: (t: number) => string) => {
      const m = new Map<string, { key: string; trades: number; wins: number; pnl: number }>();
      for (const c of a.closed) {
        const k = keyFn(c.closedAt);
        const g = m.get(k) || { key: k, trades: 0, wins: 0, pnl: 0 };
        g.trades++; if (c.pnl > 0) g.wins++; g.pnl = r2(g.pnl + c.pnl);
        m.set(k, g);
      }
      return [...m.values()].sort((x, y) => y.key.localeCompare(x.key));
    };
    const iso = (t: number) => new Date(t * 1000).toISOString();
    const week = (t: number) => { const d = new Date(t * 1000); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return 'W ' + d.toISOString().slice(0, 10); };
    return {
      trades: [...a.closed].reverse(),
      daily: group(t => iso(t).slice(0, 10)),
      weekly: group(week),
      monthly: group(t => iso(t).slice(0, 7)),
    };
  }

  async updateSettings(clientId: string, s: Partial<Settings>) {
    const a = await this.account(clientId);
    const num = (v: unknown, min: number, max: number, def: number) => (typeof v === 'number' && isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
    const next: Settings = {
      maxRiskPct: num(s.maxRiskPct, 0.1, 10, a.settings.maxRiskPct),
      dailyLossPct: num(s.dailyLossPct, 0.5, 20, a.settings.dailyLossPct),
      maxTradesPerDay: Math.round(num(s.maxTradesPerDay, 1, 50, a.settings.maxTradesPerDay)),
      commissionPerLot: num(s.commissionPerLot, 0, 100, a.settings.commissionPerLot),
      slippage: num(s.slippage, 0, 5, a.settings.slippage),
      contractSize: num(s.contractSize, 1, 1000, a.settings.contractSize),
    };
    await this.record(clientId, { type: 'settings', accountId: a.id, settings: next });
    return next;
  }

  async reset(clientId: string) {
    await this.record(clientId, { type: 'account_open', accountId: newId(), initial: 10000 });
  }

  /* ───── חשבון דמו אוטומטי ─────
     כל עסקה של המערכת נפתחת כאן בזמן אמת, במחיר החי (Ask/Bid + החלקה), עם עמלה.
     שלושה יעדים = שלוש פוזיציות של שליש; אחרי TP1 / קידום סטופ — הסטופ של היתרה מתקדם (רק לטובה).
     סיכון קבוע: autoDemo.riskPct מההון לכל עסקה — לא גדל אחרי הפסדים ולא בגלל ציון. */
  private async autoAccount() {
    const a = await this.account(AUTO);
    const want: Settings = { ...a.settings, maxRiskPct: config.autoDemo.riskPct, dailyLossPct: 100, maxTradesPerDay: 100000 };
    if (JSON.stringify(want) !== JSON.stringify(a.settings)) await this.record(AUTO, { type: 'settings', accountId: a.id, settings: want });
    return this.accounts.get(AUTO)!;
  }
  private autoParts(a: Account, f: StoredForecast) { return a.positions.filter(p => p.reason.startsWith(`auto:${f.id}:`)); }

  async autoTrade(f: StoredForecast) {
    if (!config.autoDemo.enabled || f.direction === 'WAIT' || f.sl == null) return;
    const a = await this.autoAccount();
    const t = this.hub.tick, s = a.settings;
    const reject = (code: string, p: Record<string, number | string> = {}) => this.record(AUTO, { type: 'order_rejected', accountId: a.id, reason: code, time: Date.now() / 1000, p: { ...p, f: f.id, h: f.horizon } });
    if (!t || !this.hub.isLive()) return reject('e.noLivePrice');
    const side = f.direction === 'LONG' ? 'buy' : 'sell', dir = side === 'buy' ? 1 : -1;
    const entry = side === 'buy' ? t.ask + s.slippage : t.bid - s.slippage;
    const dist = (entry - f.sl) * dir;
    if (!(dist > 0)) return reject('e.badSl');
    const balance = a.initial + a.closed.reduce((x, c) => x + c.pnl, 0), equity = balance + this.floating(a);
    const riskMoney = equity * config.autoDemo.riskPct / 100;
    const perLot = dist * s.contractSize + s.commissionPerLot;
    const tps = (f.tps ?? [f.tp!]).filter(x => x != null && (x - entry) * dir > 0);
    if (!tps.length) return reject('e.badTp');
    // גודל: סה״כ הסיכון של כל החלקים ≤ אחוז הסיכון. אם שליש קטן מהמינימום — פוזיציה אחת ליעד האמצעי
    let part = Math.floor(riskMoney / tps.length / perLot / DEFAULT_SPEC.lotStep + 1e-9) * DEFAULT_SPEC.lotStep;
    let targets = tps;
    if (part < DEFAULT_SPEC.minLot) { targets = [tps[Math.min(1, tps.length - 1)]]; part = Math.floor(riskMoney / perLot / DEFAULT_SPEC.lotStep + 1e-9) * DEFAULT_SPEC.lotStep; }
    if (part < DEFAULT_SPEC.minLot) return reject('e.tooSmall', { risk: r2(riskMoney), need: r2(perLot * DEFAULT_SPEC.minLot) });
    for (const [i, tp] of targets.entries())
      await this.open(AUTO, { side, lots: r2(part), sl: f.sl, tp, horizon: f.horizon, reason: `auto:${f.id}:${targets.length === 1 ? 2 : i + 1}` });
  }
  /** קידום סטופ ליתרת הפוזיציות של העסקה (אחרי TP1 / כל 30 פיפס) — רק לטובה */
  async autoModify(f: StoredForecast, stop: number) {
    const a = this.accounts.get(AUTO); if (!a) return;
    for (const p of this.autoParts(a, f)) {
      const better = p.side === 'buy' ? stop > p.sl : stop < p.sl;
      if (better) await this.record(AUTO, { type: 'order_modify', accountId: a.id, positionId: p.id, sl: r2(stop), time: Date.now() / 1000 });
    }
  }
  /** העסקה במערכת הסתיימה — חלקים שנשארו פתוחים בחשבון (הבדל קטן בין מחיר חי לנרות) נסגרים במחיר השוק */
  async autoSync(forecastId: string) {
    const a = this.accounts.get(AUTO); if (!a) return;
    for (const p of a.positions.filter(x => x.reason.startsWith(`auto:${forecastId}:`))) await this.close(AUTO, p.id, 'sync');
  }
  autoSummary() { return this.summary(AUTO); }
  autoJournal() { return this.journal(AUTO); }
  autoClosed() { return this.accounts.get(AUTO)?.closed ?? []; }
  autoOpen() { return this.accounts.get(AUTO)?.positions ?? []; }

  /** פתיחת עסקת דמו — עם כל בדיקות הסיכון. מחזיר שגיאה עם קוד אם נחסם */
  async open(clientId: string, req: { side: 'buy' | 'sell'; lots: number; sl: number; tp?: number | null; reason?: string; horizon?: Horizon | null }) {
    const a = await this.account(clientId);
    const reject = async (code: string, p: Record<string, number | string> = {}) => {
      await this.record(clientId, { type: 'order_rejected', accountId: a.id, reason: code, time: Date.now() / 1000, p });
      return { ok: false as const, error: code, p };
    };
    const t = this.hub.tick;
    if (!this.hub.isLive() || !t || Date.now() / 1000 - t.time > this.hub.maxPriceAge()) return reject('e.noLivePrice');
    if (req.side !== 'buy' && req.side !== 'sell') return reject('e.badSide');
    const lots = Math.round(Number(req.lots) * 100) / 100;
    if (!(lots >= DEFAULT_SPEC.minLot) || lots > DEFAULT_SPEC.maxLot) return reject('e.badLots');
    const dir = req.side === 'buy' ? 1 : -1;
    const s = a.settings;
    const entry = r2(req.side === 'buy' ? t.ask + s.slippage : t.bid - s.slippage);
    const sl = Number(req.sl), tp = req.tp == null || req.tp === ('' as any) ? null : Number(req.tp);
    if (!isFinite(sl) || (dir === 1 ? sl >= entry : sl <= entry)) return reject('e.badSl');
    if (tp !== null && (!isFinite(tp) || (dir === 1 ? tp <= entry : tp >= entry))) return reject('e.badTp');
    const day = this.today(a);
    if (day.lossLimitHit) return reject('e.dailyLoss', { pct: s.dailyLossPct });
    if (day.tradesLimitHit) return reject('e.maxTrades', { n: s.maxTradesPerDay });
    const balance = a.initial + a.closed.reduce((x, c) => x + c.pnl, 0);
    const equity = balance + this.floating(a);
    const commission = r2(s.commissionPerLot * lots);
    const risk = Math.abs(entry - sl) * lots * s.contractSize + commission;
    const maxRisk = equity * s.maxRiskPct / 100;
    if (risk > maxRisk) return reject('e.riskTooHigh', { risk: r2(risk), max: r2(maxRisk) });
    // צילום מצב של התחזית שתמכה בעסקה (אם נבחר טווח)
    const fc: Forecast | undefined = req.horizon ? this.forecaster.current[req.horizon] : undefined;
    const position: Position = {
      id: newId(), side: req.side, lots, entry, sl: r2(sl), tp: tp === null ? null : r2(tp), openedAt: Date.now() / 1000,
      reason: String(req.reason || '').slice(0, 500), horizon: req.horizon || null,
      supporting: fc ? fc.factors.filter(f => Math.sign(f.score) === dir && Math.abs(f.score) >= 0.2).map(f => f.key) : [],
      forecastDirection: fc ? fc.direction : null, commission, feed: this.hub.status().feed,
    };
    await this.record(clientId, { type: 'order_open', accountId: a.id, position });
    return { ok: true as const, position };
  }

  async close(clientId: string, positionId: string, reason: ClosedTrade['closeReason'] = 'manual', price?: number) {
    const a = await this.account(clientId);
    const p = a.positions.find(x => x.id === positionId);
    if (!p) return { ok: false as const, error: 'e.notFound' };
    const t = this.hub.tick;
    if (price === undefined) {
      if (!t || !this.hub.status().connected) return { ok: false as const, error: 'e.noLivePrice' };
      price = r2(p.side === 'buy' ? t.bid - a.settings.slippage : t.ask + a.settings.slippage);
    }
    const pnl = r2(pnlUsd(p.side === 'buy' ? 1 : -1, p.entry, price, p.lots, a.settings.contractSize) - p.commission);
    await this.record(clientId, { type: 'order_close', accountId: a.id, positionId, exit: price, closedAt: Date.now() / 1000, closeReason: reason, pnl });
    return { ok: true as const, pnl };
  }

  /** SL/TP לפי הגבוה/נמוך של נר דקה שנפתח אחרי הפוזיציה. אם שניהם בנר אחד — מניחים SL (שמרני) */
  private async checkCandle(k: Candle) {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const a of this.accounts.values()) {
        for (const p of [...a.positions]) {
          if (k.time < p.openedAt || (p.feed && p.feed !== this.hub.status().feed)) continue;
          const buy = p.side === 'buy';
          const hitSL = buy ? k.low <= p.sl : k.high >= p.sl;
          const hitTP = p.tp !== null && (buy ? k.high >= p.tp : k.low <= p.tp);
          if (hitSL) {
            const gap = buy ? k.open < p.sl : k.open > p.sl; // נפתח מעבר לסטופ ⇒ מילוי במחיר הפתיחה
            await this.close(a.clientId, p.id, 'sl', r2(gap ? k.open : p.sl));
          } else if (hitTP) await this.close(a.clientId, p.id, 'tp', p.tp!);
        }
      }
    } catch (e: any) { console.error('demo candle stops', e.message); } finally { this.busy = false; }
  }

  private busy = false;
  private async checkStops() {
    const t = this.hub.tick;
    if (!t || this.busy) return;
    this.busy = true;
    try {
      for (const a of this.accounts.values()) {
        for (const p of [...a.positions]) {
          if (p.feed && p.feed !== this.hub.status().feed) continue;
          const px = p.side === 'buy' ? t.bid : t.ask;
          const hitSL = p.side === 'buy' ? px <= p.sl : px >= p.sl;
          const hitTP = p.tp !== null && (p.side === 'buy' ? px >= p.tp : px <= p.tp);
          // זרם: מילוי במחיר בפועל (כולל פער). משיכה: המחיר עבר דרך ה-SL בין העדכונים ⇒ מילוי ב-SL
          if (hitSL) await this.close(a.clientId, p.id, 'sl', r2(this.hub.provider.pollSec ? p.sl : px));
          else if (hitTP) await this.close(a.clientId, p.id, 'tp', p.tp!);
        }
      }
    } catch (e: any) { console.error('demo stops', e.message); } finally { this.busy = false; }
  }
}
