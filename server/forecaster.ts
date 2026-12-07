/* Forecaster — מייצר תחזיות לכל טווח, שומר כל תחזית חדשה (append-only) ובודק בפועל אם הגיעה ליעד או לסטופ.
   כך נמדדת איכות המערכת על נתונים אמיתיים ולא על הנחות. */
import { EventEmitter } from 'node:events';
import { blockedForecast, expirySec, HORIZON_TF, makeForecast } from '../shared/forecast';
import type { Forecast, ForecastOutcome, Horizon, StoredForecast, TF } from '../shared/types';
import { HORIZONS } from '../shared/types';
import type { MarketHub } from './market';
import { newId, store } from './store';
import { independentSignals } from '../shared/report';

export class Forecaster extends EventEmitter {
  current: Partial<Record<Horizon, Forecast>> = {};
  history: StoredForecast[] = [];
  outcomes = new Map<string, ForecastOutcome>();
  private lastSig: Partial<Record<Horizon, string>> = {};

  constructor(private hub: MarketHub) { super(); }

  async init() {
    this.history = (await store.load('forecasts')).map(r => ({ ...r.payload, id: r.id }));
    for (const r of await store.load('forecast_outcomes')) this.outcomes.set(r.payload.forecastId, { ...r.payload, id: r.id });
    for (const h of HORIZONS) {
      const lastF = [...this.history].reverse().find(f => f.horizon === h);
      if (lastF) this.lastSig[h] = sig(lastF);
    }
    this.hub.on('analysis', (tf: TF) => this.update(tf));
    this.hub.on('status', () => this.update(null));
    this.hub.on('candle', (tf: TF) => { if (tf === '1m') this.evaluate(); });
    this.update(null);
  }

  private update(tf: TF | null) {
    let changed = false;
    for (const h of HORIZONS) {
      const { tf: a, htf: b } = HORIZON_TF[h];
      if (tf && tf !== a && tf !== b) continue;
      const st = this.hub.status();
      const A = this.hub.analyses[a], B = this.hub.analyses[b];
      const price = this.hub.tick?.mid ?? A?.price ?? 0;
      let f: Forecast;
      if (!st.connected) f = blockedForecast(h, 'w.disconnected', price);
      else if (!st.marketOpen) f = blockedForecast(h, 'w.closed', price);
      else if (!A || !B) f = blockedForecast(h, 'w.noData', price);
      else f = makeForecast(h, A, B);
      const prev = this.current[h];
      if (prev && sig(prev) === sig(f) && prev.time === f.time) continue;
      this.current[h] = f;
      changed = true;
      // שומרים רק תחזיות שנוצרו מנתונים חיים, ורק כשהתוכן השתנה
      if (st.connected && st.marketOpen && f.factors.length && sig(f) !== this.lastSig[h]) {
        this.lastSig[h] = sig(f);
        const stored: StoredForecast = { ...f, id: newId(), feed: st.feed };
        this.history.push(stored);
        if (f.direction !== 'WAIT' && this.signals().some(s => s.id === stored.id)) this.emit('signal', stored);
        store.append('forecasts', { id: stored.id, created_at: new Date(f.createdAt * 1000).toISOString(), payload: { ...f, feed: st.feed } })
          .catch(e => console.error('store forecast', e.message));
      }
    }
    if (changed) this.emit('forecasts', this.current);
  }

  /** בדיקת תוצאה: לפי נרות דקה שאחרי יצירת התחזית. אם יעד וסטופ באותו נר — נספר כסטופ (שמרני) */
  private evaluate() {
    const m1 = this.hub.candles['1m'];
    if (!m1?.length) return;
    const now = Date.now() / 1000;
    const feed = this.hub.status().feed;
    for (const f of this.history) {
      if (f.direction === 'WAIT' || this.outcomes.has(f.id) || f.sl == null || f.tp == null) continue;
      if (f.feed && f.feed !== feed) { this.record({ id: newId(), forecastId: f.id, result: 'void', exitPrice: 0, exitTime: now, pnlR: 0 }); continue; }
      const dir = f.direction === 'LONG' ? 1 : -1;
      const entry = f.price;
      const risk = Math.abs(entry - f.sl);
      const after = m1.filter(k => k.time >= f.createdAt - (f.createdAt % 60) + 60);
      let result: ForecastOutcome['result'] | null = null, exitPrice = 0, exitTime = 0;
      for (const k of after) {
        const hitSL = dir === 1 ? k.low <= f.sl : k.high >= f.sl;
        const hitTP = dir === 1 ? k.high >= f.tp : k.low <= f.tp;
        if (hitSL) { result = 'sl'; exitPrice = f.sl; exitTime = k.time; break; }
        if (hitTP) { result = 'tp'; exitPrice = f.tp; exitTime = k.time; break; }
      }
      const exp = f.createdAt + expirySec(f.horizon);
      if (!result && now >= exp && after.length) {
        const k = [...after].reverse().find(x => x.time < exp) || after[after.length - 1];
        result = 'expired'; exitPrice = k.close; exitTime = exp;
      }
      if (!result) continue;
      this.record({ id: newId(), forecastId: f.id, result, exitPrice, exitTime, pnlR: Math.round(((exitPrice - entry) * dir / risk) * 100) / 100 });
    }
  }

  private record(o: ForecastOutcome) {
    this.outcomes.set(o.forecastId, o);
    store.append('forecast_outcomes', { id: o.id, created_at: new Date().toISOString(), payload: o }).catch(e => console.error('store outcome', e.message));
    this.emit('outcome', o);
  }

  /** איתותים עצמאיים (בלי חפיפה באותו טווח) עם התוצאה שלהם */
  signals() { return independentSignals(this.history, id => this.outcomes.get(id)); }

  stats() {
    const sigs = this.signals();
    return HORIZONS.map(h => {
      const fs = sigs.filter(f => f.horizon === h);
      const res = fs.map(f => f.outcome).filter(Boolean) as ForecastOutcome[];
      const tp = res.filter(o => o.result === 'tp').length, sl = res.filter(o => o.result === 'sl').length;
      return {
        horizon: h,
        total: fs.length,
        resolved: res.length,
        tp: res.filter(o => o.result === 'tp').length,
        sl: res.filter(o => o.result === 'sl').length,
        expired: res.filter(o => o.result === 'expired').length,
        winRate: tp + sl ? tp / (tp + sl) : null, // יעד מתוך (יעד + סטופ)
        avgR: res.length ? res.reduce((s, o) => s + o.pnlR, 0) / res.length : null,
        // אחוז הצלחה מוצג כמדד אמין רק מ-30 תחזיות שהסתיימו ומעלה
        reliable: res.length >= 30,
      };
    });
  }
}

const sig = (f: Forecast) => `${f.direction}|${f.entry?.join(',')}|${f.sl}|${f.tp}`;
