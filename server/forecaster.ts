/* Forecaster — מייצר תחזיות לכל טווח, שומר כל תחזית חדשה (append-only) ובודק בפועל אם הגיעה ליעד או לסטופ.
   כך נמדדת איכות המערכת על נתונים אמיתיים ולא על הנחות. */
import { scalePnl, scaleStart, scaleStep } from '../shared/scaleout';
import { EventEmitter } from 'node:events';
import { blockedForecast, HORIZON_TF, makeForecast, makePick } from '../shared/forecast';
import { config } from './config';
import { buildSnapshot, excursion } from './research/lessons';
import type { Analysis, Candle, Forecast, ForecastOutcome, Horizon, StoredForecast, TF } from '../shared/types';
import { HORIZONS, TF_SEC } from '../shared/types';
import type { MarketHub } from './market';
import { newId, store } from './store';
import { independentSignals, isWin, ladderOf } from '../shared/report';
import type { SmartFilter, StfRec } from './stf';
import type { StfTag } from '../shared/types';

export class Forecaster extends EventEmitter {
  current: Partial<Record<Horizon, Forecast>> = {};
  history: StoredForecast[] = [];
  outcomes = new Map<string, ForecastOutcome>();
  private lastSig: Partial<Record<Horizon, string>> = {};
  private lastBar: Partial<Record<Horizon, number>> = {};
  /** Smart Trade Filter — כל איתות עובר דרכו לפני שהוא הופך לעסקה */
  stf: SmartFilter | null = null;

  constructor(private hub: MarketHub) { super(); }

  async init() {
    const all = (await store.load('forecasts')).map(r => ({ ...r.payload, id: r.id })) as StoredForecast[];
    // התחלה מחדש: מה שלפני config.epoch נשמר בצד (לא נמחק) ולא נכנס להיסטוריה, למעקב ולסטטיסטיקה
    this.history = all.filter(f => f.createdAt >= config.epoch);
    this.archived = all.filter(f => f.createdAt < config.epoch);
    const keep = new Set(this.history.map(f => f.id));
    for (const r of await store.load('forecast_outcomes')) if (keep.has(r.payload.forecastId)) this.outcomes.set(r.payload.forecastId, { ...r.payload, id: r.id });
    for (const h of HORIZONS) {
      const lastF = [...this.history].reverse().find(f => f.horizon === h);
      if (lastF) this.lastSig[h] = sig(lastF);
    }
    this.hub.on('analysis', (tf: TF) => this.update(tf));
    this.hub.on('status', () => this.update(null));
    this.hub.on('candle', (tf: TF) => { if (tf === '1m') this.evaluate(); });
    this.update(null);
    setInterval(() => this.dailyPicks(), 30_000);
  }

  /* ───── מינימום עסקאות ביום ───── */
  private picksHandled = new Set<string>();
  /** עסקאות מלפני ההתחלה מחדש — שמורות, לא מוצגות */
  archived: StoredForecast[] = [];
  /** בכל שעת בדיקה (למשל 10:00 ו-16:00): אם מתחילת היום היו פחות איתותים מהמספר הסידורי של הבדיקה — בוחרים את המועמד הכי פחות סותר */
  dailyPicks(nowMs = Date.now()) {
    const slots = config.dailyPicks;
    if (!slots.length) return;
    const st = this.hub.status();
    if (!st.connected || !st.marketOpen) return;
    const z = localParts(nowMs / 1000, config.dailyPickTz);
    if (z.wd === 0 || z.wd === 6) return; // ראשון ושבת — שוק הזהב סגור בשעות האלה
    const mins = z.h * 60 + z.mi;
    const dayKey = `${z.y}-${z.mo}-${z.d}`;
    const dayStart = nowMs / 1000 - mins * 60 - z.s;
    slots.forEach((slot, i) => {
      const key = `${dayKey}#${i}`;
      if (mins < slot || mins > slot + 120 || this.picksHandled.has(key)) return; // חלון של שעתיים אחרי שעת הבדיקה
      this.picksHandled.add(key);
      const today = this.signals().filter(s => s.createdAt >= dayStart && s.horizon !== '5m').length
        + this.archived.filter(s => s.createdAt >= dayStart && s.horizon !== '5m' && s.direction !== 'WAIT').length;
      if (today >= i + 1) return;
      this.makeDailyPick(st.feed);
    });
  }

  /** הניתוח לא מעודכן: מחיר הסגירה שלו רחוק מהמחיר החי (למשל אחרי הפעלה מחדש, כשהנרות שנטענו עדיין לא כוללים את הדקות האחרונות).
      בלי זה עסקה נפתחת במחיר שכבר לא קיים בשוק */
  stale(A: Analysis) {
    const t = this.hub.tick;
    if (!t) return false;
    return Math.abs(A.price - t.mid) > Math.max(0.3 * A.atr, 1);
  }

  /** הניתוח שממנו נלקחים הכניסה, הסטופ והיעדים (config.levelsTf), או הניתוח של הטווח עצמו */
  levelsA(A: Analysis | undefined): Analysis | undefined {
    return (config.levelsTf && this.hub.analyses[config.levelsTf]) || A;
  }

  private makeDailyPick(feed: string) {
    const cands = (['15m', '1h', '4h'] as const).map(h => {
      const { tf, htf } = HORIZON_TF[h];
      const A = this.hub.analyses[tf], B = this.hub.analyses[htf];
      const Lv = this.levelsA(A);
      const p = A && B && Lv && !this.stale(Lv) ? makePick(h, A, B, undefined, Lv) : null;
      return p && { ...p, rank: p.rank + (h === '1h' ? 3 : 0) }; // בשוויון — עדיף טווח יומי-בינוני
    }).filter(Boolean) as { f: Forecast; rank: number }[];
    if (!cands.length) return;
    let best: Forecast | null = null, tag: StfTag | undefined, rec: StfRec | null = null;
    for (const c of cands.sort((a, b) => b.rank - a.rank)) {
      if (!this.stf || this.stf.monitor) { best = c.f; break; }
      // גם עסקת היום עוברת את Smart Trade Filter. אם אף מועמד לא מאושר — אין עסקה היום (לא מאלצים)
      const { tf, htf } = HORIZON_TF[c.f.horizon];
      const cand = this.stf.pickCandidate(c.f.horizon, c.f);
      const A = this.hub.analyses[tf], B = this.hub.analyses[htf];
      if (!cand || !A) continue;
      const g = this.stf.gate(cand, A, B ?? null);
      if (g.r.decision === 'APPROVED') { best = { ...c.f, waitReasons: [] }; rec = g.rec; tag = tagOf(g.rec); break; }
    }
    if (!best || this.pauseReason(best)) return;
    const stored: StoredForecast = { ...best, id: newId(), feed, pick: true, ...trailOf(best), ...(tag ? { stf: tag } : {}) };
    try { stored.snapshot = buildSnapshot(this.hub, stored); } catch (e: any) { console.error('snapshot', e.message); }
    this.history.push(stored);
    if (rec) this.stf!.attachForecast(rec, stored.id);
    else if (this.stf?.monitor) { const { tf, htf } = HORIZON_TF[best.horizon]; const A = this.hub.analyses[tf]; if (A) { const r = this.stf.observe(best.horizon, best, A, this.hub.analyses[htf] ?? null, 'pick', stored.id); if (r) stored.stf = tagOf(r); } }
    store.append('forecasts', { id: stored.id, created_at: new Date(best.createdAt * 1000).toISOString(), payload: { ...best, feed, pick: true, ...trailOf(best), ...(tag ? { stf: tag } : {}), snapshot: stored.snapshot } })
      .catch(e => console.error('store pick', e.message));
    this.emit('signal', stored);
    this.emit('forecasts', this.current);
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
      else f = makeForecast(h, A, B, undefined, this.levelsA(A));
      // Smart Trade Filter: בכל נר חדש של הטווח הראשי — האיתות נבדק, ורק עסקה מאושרת נשמרת ונשלחת
      if (this.stf && !this.stf.monitor && st.connected && st.marketOpen && A && B && tf === a && this.lastBar[h] !== A.time) {
        this.lastBar[h] = A.time;
        const ok = this.stf.onBar(h, A, B, this.laneBusy(h));
        if (ok && !this.pauseReason(ok.f)) this.openTrade(ok.f, ok.rec, st.feed); // גם במצב אכיפה: עסקה אחת בכל רגע
      }
      const last = this.stf?.last.get(h);
      if (!this.stf?.monitor && (last && f.direction !== 'WAIT' || (last && this.stf?.waiting.has(h)))) f = { ...f, stf: { decision: this.stf!.waiting.has(h) ? 'WAITING' : last!.decision, score: last!.score, regime: last!.regime.regime, version: last!.version, fails: last!.fails, waits: last!.waits } };
      const prev = this.current[h];
      if (prev && sig(prev) === sig(f) && prev.time === f.time) continue;
      this.current[h] = f;
      changed = true;
      // שומרים רק תחזיות שנוצרו מנתונים חיים, ורק כשהתוכן השתנה
      // עם Smart Trade Filter: עסקאות נפתחות רק דרך openTrade. כאן נשמרות רק תחזיות WAIT (לתיעוד)
      // הפסקה בין עסקאות — האיתות מוצג באתר אבל לא נפתח
      const paused = st.connected && st.marketOpen && f.factors.length && sig(f) !== this.lastSig[h] && (!this.stf || this.stf.monitor) ? this.pauseReason(f) : null;
      if (paused) { this.lastSig[h] = sig(f); this.current[h] = f = { ...f, paused }; }
      if (!paused && st.connected && st.marketOpen && f.factors.length && sig(f) !== this.lastSig[h] && (!this.stf || this.stf.monitor || f.direction === 'WAIT') && !(f.direction !== 'WAIT' && A && this.stale(this.levelsA(A) ?? A))) {
        this.lastSig[h] = sig(f);
        const stored: StoredForecast = { ...f, id: newId(), feed: st.feed, ...trailOf(f) };
        // צילום מצב מלא רק לעסקאות (לא ל-WAIT) — נשמר פעם אחת ולא מחושב מחדש
        if (f.direction !== 'WAIT') { try { stored.snapshot = buildSnapshot(this.hub, stored); } catch (e: any) { console.error('snapshot', e.message); } }
        this.history.push(stored);
        const isSignal = f.direction !== 'WAIT' && this.signals().some(s => s.id === stored.id);
        // מצב מעקב: העסקה נפתחת כרגיל, ו-Smart Filter רושם מה היה מחליט
        if (isSignal && this.stf?.monitor && A) { const r = this.stf.observe(h, f, A, B ?? null, 'engine', stored.id); if (r) { stored.stf = tagOf(r); this.current[h] = { ...f, stf: stored.stf }; } }
        if (isSignal) this.emit('signal', stored);
        store.append('forecasts', { id: stored.id, created_at: new Date(f.createdAt * 1000).toISOString(), payload: { ...f, feed: st.feed, ...trailOf(f), ...(stored.stf ? { stf: stored.stf } : {}), ...(stored.snapshot ? { snapshot: stored.snapshot } : {}) } })
          .catch(e => console.error('store forecast', e.message));
      }
    }
    if (changed) this.emit('forecasts', this.current);
  }

  /** הפסקה בין עסקאות: מחזיר סיבה אם לא פותחים את האיתות עכשיו, או null */
  pauseReason(f: Forecast, now = Date.now() / 1000): Forecast['paused'] | null {
    if (f.direction === 'WAIT' || f.quality >= config.spacing.minQuality) return null;
    const sigs = this.signals();
    const open = sigs.filter(s => !s.outcome);
    if (open.length) {
      const o = open.at(-1)!;
      return { key: 'w.pauseOpen', p: { dir: o.direction, h: o.pick ? 'pick' : o.horizon, q: config.spacing.minQuality } };
    }
    const lastExit = Math.max(0, ...sigs.map(s => s.outcome?.exitTime ?? 0));
    const left = lastExit + config.spacing.cooldownMin * 60 - now;
    if (left > 0) return { key: 'w.pauseCool', p: { m: Math.ceil(left / 60), q: config.spacing.minQuality } };
    return null;
  }

  /** עסקה פתוחה (שעוד לא הסתיימה) בטווח הזה */
  laneBusy(h: Horizon) { const last = this.signals().filter(s => !s.pick && s.horizon === h).at(-1); return !!last && !last.outcome; }

  /** עסקה שאושרה ע"י Smart Trade Filter */
  private openTrade(f0: Forecast, rec: StfRec, feed: string) {
    const f: Forecast = { ...f0, waitReasons: [], stf: tagOf(rec) };
    const stored: StoredForecast = { ...f, id: newId(), feed, ...trailOf(f) };
    try { stored.snapshot = buildSnapshot(this.hub, stored); } catch (e: any) { console.error('snapshot', e.message); }
    this.history.push(stored);
    this.lastSig[f.horizon] = sig(f);
    this.stf!.attachForecast(rec, stored.id);
    store.append('forecasts', { id: stored.id, created_at: new Date(f.createdAt * 1000).toISOString(), payload: { ...f, feed, ...trailOf(f), ...(stored.snapshot ? { snapshot: stored.snapshot } : {}) } })
      .catch(e => console.error('store forecast', e.message));
    this.emit('signal', stored);
  }

  /** בדיקת תוצאה: לפי נרות דקה שאחרי יצירת התחזית. אם יעד וסטופ באותו נר — נספר כסטופ (שמרני) */
  private tpSeen = new Map<string, number>();
  private stepSeen = new Map<string, number>();
  private tpReady = false;
  private evaluate() {
    const m1 = this.hub.candles['1m'];
    if (!m1?.length) return;
    try { this.evaluateAll(m1 as Candle[]); } finally { this.tpReady = true; }
    try { this.stf?.evaluateShadows(); } catch (e: any) { console.error('stf shadows', e.message); }
  }

  /** הנרות מתחילת העסקה ועד עכשיו: נרות דקה, ואם העסקה ישנה מהזיכרון של נרות הדקה — נרות גסים יותר למילוי הפער
      (כללים שמרניים: סטופ קודם בכל נר, כך שנר גס לא מייפה תוצאה) */
  pathFrom(start: number): Candle[] {
    const m1 = this.hub.candles['1m'] || [];
    const m1Start = m1[0]?.time ?? Infinity;
    if (m1Start <= start) return m1.filter(k => k.time >= start);
    for (const tf of ['5m', '15m', '1h', '4h', '1d'] as TF[]) {
      const arr = this.hub.candles[tf], sec = TF_SEC[tf];
      if (!arr?.length || arr[0].time > start) continue;
      const s0 = Math.ceil(start / sec) * sec;
      const coarse = arr.filter(k => k.time >= s0 && k.time + sec <= m1Start);
      const cEnd = coarse.length ? coarse[coarse.length - 1].time + sec : s0;
      return [...coarse, ...m1.filter(k => k.time >= cEnd)];
    }
    return m1.filter(k => k.time >= start);
  }

  /** כל עסקה נשארת פתוחה עד סטופ או יעד — בלי פקיעה בזמן. התוצאה תמיד רווח או הפסד */
  private evaluateAll(m1: Candle[]) {
    const now = Date.now() / 1000;
    const feed = this.hub.status().feed;
    for (const f of this.history) {
      if (f.direction === 'WAIT' || this.outcomes.has(f.id) || f.sl == null || f.tp == null) continue;
      if (f.feed && f.feed !== feed) { this.record({ id: newId(), forecastId: f.id, result: 'void', exitPrice: 0, exitTime: now, pnlR: 0 }); continue; }
      const dir = f.direction === 'LONG' ? 1 : -1;
      const entry = f.price;
      const risk = Math.abs(entry - f.sl);
      const after = this.pathFrom(f.createdAt - (f.createdAt % 60) + 60);
      let result: ForecastOutcome['result'] | null = null, exitPrice = 0, exitTime = 0;
      if (f.tps) {
        // שלושה יעדים: שליש בכל יעד, סטופ לכניסה אחרי TP1. pnlR = הרווח המשוקלל של כל החלקים
        const S = scaleStart(dir, entry, f.sl, f.tps, f.trailStep ?? 0, !f.trailNotify, f.beAt ?? 1);
        for (const k of after) {
          scaleStep(S, k.high, k.low);
          if (S.done) { exitTime = k.time; break; }
        }
        // התראה על יעד ביניים (TP1/TP2) — כדי להזיז סטופ לכניסה. אחרי הפעלה מחדש: לא שולחים שוב יעדים ישנים
        if (!S.done && S.hits > (this.tpSeen.get(f.id) ?? 0)) {
          this.tpSeen.set(f.id, S.hits);
          if (this.tpReady) this.emit('tpHit', f, S.hits, S.stop);
        }
        // קידום סטופ: הודעה בכל שלב (כל 30 פיפס לטובה)
        if (!S.done && S.steps > (this.stepSeen.get(f.id) ?? 0)) {
          this.stepSeen.set(f.id, S.steps);
          if (this.tpReady) this.emit('trail', f, S.steps, S.stop, S.hits);
        }
        if (!S.done) continue;
        this.tpSeen.delete(f.id); this.stepSeen.delete(f.id);
        // רווח = לפחות TP1 הושג (שליש ממומש והסטופ בכניסה); הפסד = סטופ לפני TP1
        // רווח/הפסד לפי התוצאה בפועל: TP1 ומעלה, או סטופ מקודם שנסגר ברווח — רווח; סטופ בכניסה או מתחת — הפסד
        result = S.hits >= (f.beAt ?? 1) || scalePnl(S) > 0 ? 'tp' : 'sl'; // הגיעה ליעד שבו הסטופ עובר לכניסה (TP2) = הצלחה
        const ex = excursion(after, f, exitTime);
        this.record({ id: newId(), forecastId: f.id, result, exitPrice: Math.round(S.exit! * 100) / 100, exitTime, pnlR: Math.round((scalePnl(S) / risk) * 100) / 100, tpHits: S.hits, ...(S.trail ? { steps: S.steps } : {}),
          mfe: ex.mfe, mae: ex.mae, mfeR: ex.mfeR, maeR: ex.maeR, ...(ex.wentAgainstFirst != null ? { wentAgainstFirst: ex.wentAgainstFirst } : {}) });
        continue;
      }
      for (const k of after) {
        const hitSL = dir === 1 ? k.low <= f.sl : k.high >= f.sl;
        const hitTP = dir === 1 ? k.high >= f.tp : k.low <= f.tp;
        if (hitSL) { result = 'sl'; exitPrice = f.sl; exitTime = k.time; break; }
        if (hitTP) { result = 'tp'; exitPrice = f.tp; exitTime = k.time; break; }
      }
      if (!result) continue;
      const ex = excursion(after, f, exitTime);
      this.record({ id: newId(), forecastId: f.id, result, exitPrice, exitTime, pnlR: Math.round(((exitPrice - entry) * dir / risk) * 100) / 100,
        mfe: ex.mfe, mae: ex.mae, mfeR: ex.mfeR, maeR: ex.maeR, ...(ex.wentAgainstFirst != null ? { wentAgainstFirst: ex.wentAgainstFirst } : {}) });
    }
  }

  private record(o: ForecastOutcome) {
    this.outcomes.set(o.forecastId, o);
    const f = this.history.find(x => x.id === o.forecastId);
    if (f && this.stf) { try { this.stf.onTradeOutcome(f, o); } catch (e: any) { console.error('stf review', e.message); } }
    store.append('forecast_outcomes', { id: o.id, created_at: new Date().toISOString(), payload: o }).catch(e => console.error('store outcome', e.message));
    this.emit('outcome', o);
  }

  /** איתותים עצמאיים (בלי חפיפה באותו טווח) עם התוצאה שלהם */
  signals() { return independentSignals(this.history, id => this.outcomes.get(id)); }

  stats() {
    const all = this.signals();
    const sigs = all.filter(s => !s.pick);
    const rows: { key: Horizon | 'pick'; fs: typeof all }[] = [...HORIZONS.map(h => ({ key: h as Horizon | 'pick', fs: sigs.filter(f => f.horizon === h) })), { key: 'pick', fs: all.filter(s => s.pick) }];
    return rows.map(({ key: h, fs }) => {
      const res = fs.map(f => f.outcome).filter(Boolean) as ForecastOutcome[];
      const tp = res.filter(isWin).length, sl = res.length - tp;
      return {
        horizon: h,
        total: fs.length,
        resolved: res.length,
        tp, sl,
        winRate: res.length ? tp / res.length : null, // רווח מתוך כל העסקאות שנסגרו (אין פקיעה — רק רווח או הפסד)
        ladder: ladderOf(res),
        avgR: res.length ? res.reduce((s, o) => s + o.pnlR, 0) / res.length : null,
        // אחוז הצלחה מוצג כמדד אמין רק מ-30 תחזיות שהסתיימו ומעלה
        reliable: res.length >= 30,
      };
    });
  }
}

const tagOf = (r: StfRec): StfTag => ({ decision: r.decision, score: r.score, regime: r.regime, version: r.version, fails: r.fails, waits: r.waits, recId: r.id, ...(r.waitedBars ? { waitedBars: r.waitedBars } : {}) });

/** קידום סטופ לעסקה חדשה (נקבע ברגע היצירה ולא משתנה אחר כך) */
const trailOf = (f: Forecast) => f.direction === 'WAIT' ? {} : { beAt: config.beAt, ...(config.trail.pips > 0 ? { trailStep: Math.round(config.trail.pips * config.trail.pip * 100) / 100, trailNotify: true } : {}) };

/** חלקי תאריך באזור זמן נתון (wd: 0=ראשון) */
function localParts(t: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

const sig = (f: Forecast) => `${f.direction}|${f.entry?.join(',')}|${f.sl}|${f.tp}`;
