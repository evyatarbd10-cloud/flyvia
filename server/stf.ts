/* Smart Trade Filter — השירות החי.
   • כל איתות (מנוע, עסקת היום, אסטרטגיה מהמחקר) עובר כאן לפני שהוא הופך לעסקה. אף שיטה לא מאשרת עסקה לבד.
   • WAITING: ממשיכים לעקוב בכל נר חדש עד שהאישור החסר מגיע, או שההזדמנות פגה (EXPIRED).
   • עסקאות שנפסלו / פגו נשמרות כעסקאות וירטואליות ונבדקות מול המחיר בפועל (אחרי עלויות) — כדי לדעת אם הסינון צדק.
   • ביקורת עצמית אחרי כל עסקה, עצירת מסחר בחריגה ממגבלות, גרסאות לוגיקה עם השוואה וחזרה לאחור.
   • אחסון append-only: רק מוסיפים אירועים, לא מוחקים ולא משנים. */
import { EventEmitter } from 'node:events';
import type { Analysis, Candle, Forecast, ForecastOutcome, Horizon, StoredForecast } from '../shared/types';
import { TF_SEC } from '../shared/types';
import { HORIZON_TF, makePick } from '../shared/forecast';
import { evaluate, STF_V1, type Candidate, type CheckId, type NewsEvent, type StfCtx, type StfDecision, type StfResult, type StfVersion, type StfRegime } from '../shared/stf';
import { scalePnl, scaleStart, scaleStep } from '../shared/scaleout';
import { costPerTrade } from '../shared/research/backtest';
import { methodOf } from '../shared/report';
import type { StfStudy } from './research/stfStudy';
import { config } from './config';
import type { MarketHub } from './market';
import { newId, store, type Table } from './store';

const r2 = (v: number) => Math.round(v * 100) / 100;

export interface StfRec {
  id: string; at: number; horizon: Horizon; source: Candidate['source']; strategyId?: string;
  dir: 1 | -1; price: number; time: number; entry: [number, number]; sl: number; tps: [number, number, number]; rr: number;
  decision: StfDecision; score: number; regime: StfRegime; version: string;
  checks: StfResult['checks']; fails: CheckId[]; waits: CheckId[]; components: Record<string, number>; legacy: boolean; netRR: number; costR: number;
  factors: { m: string; s: number }[];
  /** תוצאה לפי הגרסה המוצעת (נבדקת במקביל בזמן אמת) */ alt?: { id: string; decision: StfDecision; score: number };
  forecastId?: string; waitedBars?: number; why?: string; shadow?: boolean; origin?: string;
}
export interface ShadowOut { recId: string; exitTime: number; exit: number; pnlR: number; netR: number; tpHits: number; mfeR: number; maeR: number; againstFirst: boolean }
export interface Review {
  id: string; kind: 'trade' | 'shadow'; at: number; horizon: Horizon; decision: StfDecision; netR: number;
  justified: boolean; timing: 'early' | 'late' | 'ok'; missing: string[]; misleading: string[]; regimeFit: boolean;
  waitBetterR: number | null; verdict: 'good' | 'lucky' | 'natural' | 'logic' | 'filterRight' | 'filterMissed';
}
export interface Halt { active: boolean; reason: 'dailyLoss' | 'consecutive' | 'degraded' | null; since: number | null; until: number | null; p?: Record<string, number> }
export interface Proposal { id: string; createdAt: number; base: string; threshold: number; weights: StfVersion['weights']; hist: NonNullable<StfStudy['proposal']>; status: 'testing' | 'ready' | 'failed' | 'applied' | 'superseded' }

interface Waiting { rec: StfRec; cand: Candidate; bars: number; lastBar: number }

/* ───── לוח שנה כלכלי (פרסומים משמעותיים בדולר) ───── */
class News {
  events: NewsEvent[] = []; ok = false; error: string | null = null; fetchedAt = 0;
  async refresh() {
    if (!config.stf.newsUrl) { this.ok = false; this.error = 'off'; return; }
    if (Date.now() / 1000 - this.fetchedAt < 3600) return; // לא יותר מפעם בשעה
    this.fetchedAt = Date.now() / 1000;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(config.stf.newsUrl, { signal: ctl.signal, headers: { 'User-Agent': 'gold-ai/1.0' } }).finally(() => clearTimeout(t));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = await r.json() as any[];
      this.events = rows.filter(x => ['USD', 'ALL'].includes(String(x.country).toUpperCase())).map(x => ({ time: Date.parse(x.date) / 1000, title: String(x.title || ''), currency: String(x.country), impact: String(x.impact || '').toLowerCase().startsWith('high') ? 'high' : String(x.impact || '').toLowerCase().startsWith('med') ? 'medium' : 'low' } as NewsEvent)).filter(x => isFinite(x.time));
      this.ok = true; this.error = null;
    } catch (e: any) { this.ok = this.events.length > 0 && this.events.some(x => x.time > Date.now() / 1000); this.error = String(e?.message || e); }
  }
  upcoming(h = 48) { const now = Date.now() / 1000; return this.events.filter(e => e.impact === 'high' && e.time > now - 3600 && e.time < now + h * 3600).sort((a, b) => a.time - b.time); }
}

export class SmartFilter extends EventEmitter {
  versions: StfVersion[] = [STF_V1];
  activeId = 'stf-1';
  recs: StfRec[] = [];
  shadowOut = new Map<string, ShadowOut>();
  reviews = new Map<string, Review>();
  waiting = new Map<string, Waiting>();
  halt: Halt = { active: false, reason: null, since: null, until: null };
  resumedAt = 0;
  study: StfStudy | null = null;
  proposals: Proposal[] = [];
  last = new Map<string, StfResult & { at: number }>();
  /** ספירה יומית של כל ההחלטות (כולל כאלה שלא נשמרו כעסקה וירטואלית) */
  tally = new Map<string, Record<string, number>>();
  news = new News();
  table: Table = 'research_events';
  private shadowBusy = new Map<string, string>();
  private ready = false;
  /** גישה לעסקאות המנוע (לביקורת, להגבלות ולסטטיסטיקה) */
  trades: () => { f: StoredForecast; o: ForecastOutcome | null }[] = () => [];
  path: (start: number) => Candle[] = () => [];

  constructor(private hub: MarketHub) { super(); }

  active(): StfVersion { return this.versions.find(v => v.id === this.activeId) ?? STF_V1; }
  proposal(): Proposal | null { return this.proposals.filter(p => p.status === 'testing' || p.status === 'ready').at(-1) ?? null; }

  async init() {
    if (!(await store.probe('research_events'))) this.table = 'demo_events';
    const rows = (await store.load(this.table)).filter(r => this.table === 'research_events' ? String(r.payload?.type || '').startsWith('stf_') : r.client_id === 'stf');
    for (const r of rows) this.apply(r.payload);
    // התחלה מחדש: החלטות ועסקאות וירטואליות מלפני config.epoch לא נכנסות לסטטיסטיקה (נשמרות בבסיס הנתונים)
    this.recs = this.recs.filter(r => r.at >= config.epoch);
    const keep = new Set(this.recs.map(r => r.id));
    for (const id of [...this.shadowOut.keys()]) if (!keep.has(id)) this.shadowOut.delete(id);
    for (const [id, v] of [...this.reviews]) if (v.at < config.epoch) this.reviews.delete(id);
    const d0 = new Date(config.epoch * 1000).toISOString().slice(0, 10);
    for (const d of [...this.tally.keys()]) if (d < d0) this.tally.delete(d);
    for (const r of this.recs) if (r.shadow && !this.shadowOut.has(r.id)) this.shadowBusy.set(r.horizon + (r.source === 'pick' ? ':pick' : ''), r.id);
    this.ready = true;
    this.news.refresh().catch(() => {});
    setInterval(() => this.news.refresh().catch(() => {}), 15 * 60_000).unref();
    setInterval(() => this.checkHalt(), 60_000).unref();
  }

  private async persist(p: any) {
    this.apply(p);
    const row = { id: newId(), created_at: new Date().toISOString(), client_id: this.table === 'demo_events' ? 'stf' : null, payload: p };
    await store.append(this.table, row).catch(e => console.error('stf store', e.message));
  }
  private apply(p: any) {
    switch (p?.type) {
      case 'stf_rec': { const i = this.recs.findIndex(r => r.id === p.rec.id); if (i >= 0) this.recs[i] = p.rec; else this.recs.push(p.rec); break; }
      case 'stf_shadow_out': this.shadowOut.set(p.out.recId, p.out); break;
      case 'stf_review': this.reviews.set(p.review.id, p.review); break;
      case 'stf_halt': this.halt = p.halt; break;
      case 'stf_resume': this.halt = { active: false, reason: null, since: null, until: null }; this.resumedAt = p.at; break;
      case 'stf_version': if (!this.versions.some(v => v.id === p.version.id)) this.versions.push(p.version); break;
      case 'stf_active': this.activeId = p.id; break;
      case 'stf_study': this.study = p.study; break;
      case 'stf_proposal': { const i = this.proposals.findIndex(x => x.id === p.proposal.id); if (i >= 0) this.proposals[i] = p.proposal; else this.proposals.push(p.proposal); break; }
      case 'stf_tally': this.tally.set(p.day, p.counts); break;
    }
  }

  /* ───── הקשר לבדיקה ───── */
  private ctx(h: Horizon, A: Analysis, H: Analysis | null): StfCtx {
    const st = this.hub.status(), tick = this.hub.tick, now = Date.now() / 1000;
    const candles = (this.hub.candles[A.tf] || []).filter(k => k.complete);
    const live = this.trades().filter(x => x.o && x.o.result !== 'void' && x.f.horizon === h && !x.f.pick).slice(-50);
    const cost = costPerTrade(config.research.costs);
    const netR = (x: { f: StoredForecast; o: ForecastOutcome | null }) => x.o!.pnlR - cost / (Math.abs(x.f.price - (x.f.sl ?? x.f.price)) || 1);
    return {
      now, A, H, candles: candles.slice(-400), barComplete: candles.at(-1)?.time === A.time, mode: 'live',
      data: { connected: st.connected, marketOpen: st.marketOpen, ageSec: st.lastCandleUpdate ? now - st.lastCandleUpdate : null, spread: st.quotes && tick && tick.ask > tick.bid ? tick.ask - tick.bid : null },
      news: { ok: this.news.ok, events: this.news.events },
      cost: Math.max(cost, st.quotes && tick && tick.ask > tick.bid ? tick.ask - tick.bid + config.research.costs.slippage : 0),
      halt: { active: this.halt.active, reason: this.halt.reason },
      live: live.length ? { n: live.length, avgR: live.reduce((s, x) => s + netR(x), 0) / live.length } : null,
    };
  }

  private candFrom(h: Horizon, f: Forecast, source: Candidate['source']): Candidate | null {
    if (f.direction === 'WAIT' || f.sl == null || !f.tps || !f.entry) return null;
    return { source, horizon: h, tf: f.tf, htf: f.htf, dir: f.direction === 'LONG' ? 1 : -1, price: f.price, time: f.time, entry: f.entry, sl: f.sl, tps: f.tps, rr: f.rr ?? 0, score: f.score, quality: f.quality, factors: f.factors, legacyFails: f.waitReasons };
  }

  private recOf(c: Candidate, r: StfResult, extra: Partial<StfRec> = {}): StfRec {
    return {
      id: newId(), at: Date.now() / 1000, horizon: c.horizon, source: c.source, ...(c.strategyId ? { strategyId: c.strategyId } : {}),
      dir: c.dir, price: c.price, time: c.time, entry: c.entry, sl: c.sl, tps: c.tps, rr: c.rr,
      decision: r.decision, score: r.score, regime: r.regime.regime, version: r.version, checks: r.checks, fails: r.fails, waits: r.waits,
      components: r.components, legacy: r.legacy, netRR: r.netRR, costR: r.costR,
      factors: c.factors.filter(x => Math.abs(x.score) >= 0.2).map(x => ({ m: methodOf(x.key) ?? x.key, s: r2(x.score) })), ...extra,
    };
  }

  private run(c: Candidate, ctx: StfCtx) {
    const r = evaluate(c, ctx, this.active());
    const p = this.proposal();
    const alt = p ? (() => { const v = this.versionOf(p); const a = evaluate(c, ctx, v); return { id: v.id, decision: a.decision, score: a.score }; })() : undefined;
    this.count(r);
    this.last.set(c.horizon + (c.source === 'pick' ? ':pick' : ''), { ...r, at: ctx.now });
    return { r, alt };
  }
  private versionOf(p: Proposal): StfVersion { const b = this.active(); return { id: p.id, createdAt: p.createdAt, params: { ...b.params, threshold: p.threshold }, weights: p.weights, note: { key: 'sv.prop' }, parent: b.id }; }

  private count(r: StfResult) {
    const day = new Date().toISOString().slice(0, 10);
    const t = this.tally.get(day) ?? {};
    t[r.decision] = (t[r.decision] ?? 0) + 1;
    for (const f of r.fails) t['f:' + f] = (t['f:' + f] ?? 0) + 1;
    for (const w of r.waits) t['w:' + w] = (t['w:' + w] ?? 0) + 1;
    if (r.legacy) t.legacy = (t.legacy ?? 0) + 1;
    this.tally.set(day, t);
    // שומרים את הספירה של אתמול פעם אחת, כשמתחיל יום חדש
    for (const [d, counts] of this.tally) if (d < day && !(counts as any)._saved) { (counts as any)._saved = 1; this.persist({ type: 'stf_tally', day: d, counts }); }
  }

  /** נר חדש בטווח h: מחזיר את התחזית שאושרה (אם יש) */
  onBar(h: Horizon, A: Analysis, H: Analysis, laneBusy: boolean, mk: typeof makePick = makePick): { f: Forecast; rec: StfRec } | null {
    if (!this.ready) return null;
    // עסקה פתוחה בטווח הזה — לא מחפשים כניסה חדשה (עסקה אחת בכל פעם)
    if (laneBusy) { if (this.waiting.delete(h)) this.emit('changed'); return null; }
    const ctx = this.ctx(h, A, H);
    const fresh = mk(h, A, H);
    const cand = fresh ? this.candFrom(h, fresh.f, 'engine') : null;
    const w = this.waiting.get(h);
    if (w && w.lastBar !== A.time) {
      w.lastBar = A.time;
      const why = !cand || cand.dir !== w.cand.dir ? 'flip' : this.movedAway(w.cand) ;
      if (why) { this.expire(h, w, why); }
      else {
        const { r, alt } = this.run(cand!, ctx);
        if (r.decision === 'APPROVED') { this.waiting.delete(h); const rec = this.recOf(cand!, r, { alt, waitedBars: w.bars + 1, origin: w.rec.id }); this.persist({ type: 'stf_rec', rec }); return { f: fresh!.f, rec }; }
        if (r.decision === 'WAITING') { w.bars++; if (w.bars >= this.active().params.maxWaitBars) this.expire(h, w, 'timeout'); return null; }
        this.waiting.delete(h);
        this.shadow(cand!, r, alt, { origin: w.rec.id, waitedBars: w.bars + 1 });
        return null;
      }
    }
    if (this.waiting.has(h) || !cand) return null;
    const { r, alt } = this.run(cand, ctx);
    if (r.decision === 'APPROVED') { const rec = this.recOf(cand, r, { alt }); this.persist({ type: 'stf_rec', rec }); return { f: fresh!.f, rec }; }
    if (r.decision === 'WAITING') {
      const rec = this.recOf(cand, r, { alt });
      this.waiting.set(h, { rec, cand, bars: 0, lastBar: A.time });
      this.emit('changed');
      return null;
    }
    this.shadow(cand, r, alt);
    return null;
  }

  /** עסקת היום / אסטרטגיה מהמחקר — אותו מנגנון בדיוק */
  gate(c: Candidate, A: Analysis, H: Analysis | null): { r: StfResult; rec: StfRec } {
    const { r, alt } = this.run(c, this.ctx(c.horizon, A, H));
    const rec = this.recOf(c, r, { alt });
    if (r.decision === 'APPROVED') this.persist({ type: 'stf_rec', rec });
    else if (c.source !== 'strategy') this.shadow(c, r, alt);
    return { r, rec };
  }
  pickCandidate(h: Horizon, f: Forecast) { return this.candFrom(h, f, 'pick'); }

  /** מצב מעקב: העסקה כבר נפתחה (לפי המנוע). הסינון רק מדרג ורושם — והתוצאה האמיתית של העסקה מלמדת אם היה צודק */
  observe(h: Horizon, f: Forecast, A: Analysis, H: Analysis | null, source: Candidate['source'], forecastId: string): StfRec | null {
    if (!this.ready) return null;
    const c = this.candFrom(h, f, source);
    if (!c) return null;
    const { r, alt } = this.run(c, this.ctx(h, A, H));
    const rec = this.recOf(c, r, { alt, forecastId });
    this.persist({ type: 'stf_rec', rec });
    this.emit('changed');
    return rec;
  }
  get monitor() { return config.stf.mode === 'monitor'; }

  /** ההזדמנות כבר לא רלוונטית: המחיר הגיע ל-TP1 או לסטופ מאז האיתות */
  private movedAway(c: Candidate): string | null {
    const cs = (this.hub.candles[HORIZON_TF[c.horizon].tf] || []).filter(k => k.time > c.time);
    for (const k of cs) {
      if (c.dir === 1 ? k.low <= c.sl : k.high >= c.sl) return 'invalid';
      if (c.dir === 1 ? k.high >= c.tps[0] : k.low <= c.tps[0]) return 'moved';
    }
    return null;
  }
  private expire(h: Horizon, w: Waiting, why: string) {
    this.waiting.delete(h);
    const rec: StfRec = { ...w.rec, decision: 'EXPIRED', why, waitedBars: w.bars };
    this.count({ decision: 'EXPIRED', fails: [], waits: [], legacy: false } as any);
    this.toShadow(rec);
  }
  private shadow(c: Candidate, r: StfResult, alt: StfRec['alt'], extra: Partial<StfRec> = {}) { this.toShadow(this.recOf(c, r, { alt, ...extra })); }
  /** עסקה וירטואלית: רק אחת בכל פעם בכל טווח (כמו עסקה אמיתית), כדי שאותו מהלך לא ייספר הרבה פעמים */
  private toShadow(rec: StfRec) {
    const lane = rec.horizon + (rec.source === 'pick' ? ':pick' : '');
    if (this.shadowBusy.has(lane)) { this.emit('changed'); return; }
    rec.shadow = true;
    this.shadowBusy.set(lane, rec.id);
    this.persist({ type: 'stf_rec', rec });
    this.emit('changed');
  }

  /** בדיקת עסקאות וירטואליות מול המחיר בפועל — אותם כללים כמו עסקה אמיתית (שלושה יעדים, קידום סטופ, סטופ קודם בנר) */
  evaluateShadows() {
    if (!this.ready) return;
    const cost = costPerTrade(config.research.costs), trail = config.trail.pips > 0 ? config.trail.pips * config.trail.pip : 0;
    for (const rec of this.recs) {
      if (!rec.shadow || this.shadowOut.has(rec.id)) continue;
      const start = Math.max(rec.at, rec.time + TF_SEC[HORIZON_TF[rec.horizon].tf]);
      const path = this.path(start - (start % 60) + 60);
      if (!path.length) continue;
      const S = scaleStart(rec.dir, rec.price, rec.sl, rec.tps, trail);
      const risk = Math.abs(rec.price - rec.sl) || 1e-9;
      let mfe = 0, mae = 0, firstAgainst: boolean | null = null, exitTime = 0;
      for (const k of path) {
        const fav = rec.dir === 1 ? k.high - rec.price : rec.price - k.low, adv = rec.dir === 1 ? rec.price - k.low : k.high - rec.price;
        if (firstAgainst == null && (adv >= 0.5 * risk || fav >= 0.5 * risk)) firstAgainst = adv >= 0.5 * risk;
        mfe = Math.max(mfe, fav); mae = Math.max(mae, adv);
        scaleStep(S, k.high, k.low);
        if (S.done) { exitTime = k.time; break; }
      }
      if (!S.done) continue;
      const out: ShadowOut = { recId: rec.id, exitTime, exit: r2(S.exit!), pnlR: r2(scalePnl(S) / risk), netR: r2((scalePnl(S) - cost) / risk), tpHits: S.hits, mfeR: r2(mfe / risk), maeR: r2(mae / risk), againstFirst: !!firstAgainst };
      this.persist({ type: 'stf_shadow_out', out });
      const lane = rec.horizon + (rec.source === 'pick' ? ':pick' : '');
      if (this.shadowBusy.get(lane) === rec.id) this.shadowBusy.delete(lane);
      this.review(rec, out.netR, out.maeR, out.mfeR, out.againstFirst, 'shadow', rec.id);
      this.emit('changed');
    }
  }

  /* ───── ביקורת עצמית ───── */
  onTradeOutcome(f: StoredForecast, o: ForecastOutcome) {
    if (o.result === 'void') return;
    const rec = this.recs.find(r => r.forecastId === f.id);
    if (!rec) return;
    const cost = costPerTrade(config.research.costs), risk = Math.abs(f.price - (f.sl ?? f.price)) || 1;
    this.review(rec, r2(o.pnlR - cost / risk), o.maeR ?? null, o.mfeR ?? null, o.wentAgainstFirst ?? null, 'trade', f.id);
    this.checkHalt();
  }
  attachForecast(rec: StfRec, forecastId: string) { rec.forecastId = forecastId; this.persist({ type: 'stf_rec', rec }); this.emit('changed'); }

  private review(rec: StfRec, netR: number, maeR: number | null, mfeR: number | null, againstFirst: boolean | null, kind: 'trade' | 'shadow', id: string) {
    const ck = (id: CheckId) => rec.checks.find(x => x.id === id);
    const mv = Number(ck('late')?.p?.mv ?? 0);
    const timing: Review['timing'] = mv >= 1.5 && (mfeR ?? 0) < 0.5 ? 'late' : againstFirst && (maeR ?? 0) >= 0.5 ? 'early' : 'ok';
    const missing = rec.checks.filter(x => x.status === 'na' && ['news', 'spread'].includes(x.id)).map(x => x.id as string);
    for (const [k, v] of Object.entries(rec.components)) if (v < 0.35) missing.push('c:' + k);
    const regimeFit = (rec.regime === 'up' && rec.dir === 1) || (rec.regime === 'down' && rec.dir === -1) || (rec.regime === 'reversal' && rec.components.regime >= 0.7);
    const win = netR > 0;
    // שיטות שהטעו: בעסקה מפסידה — אלה שתמכו; בעסקה מרוויחה — אלה שהתנגדו
    const misleading = rec.factors.filter(x => (win ? Math.sign(x.s) !== rec.dir : Math.sign(x.s) === rec.dir)).map(x => x.m);
    // האם המתנה הייתה משפרת: המחיר הלך נגד לפחות 0.3R לפני שהגיע לרווח
    const waitBetterR = againstFirst && maeR != null && maeR >= 0.3 ? r2(Math.min(maeR, 1)) : null;
    const justified = rec.decision === 'APPROVED';
    let verdict: Review['verdict'];
    if (kind === 'shadow') verdict = win ? 'filterMissed' : 'filterRight';
    else if (win) verdict = regimeFit && timing !== 'late' ? 'good' : 'lucky';
    else verdict = timing !== 'ok' || !regimeFit || missing.some(x => !x.startsWith('c:history')) ? 'logic' : 'natural';
    const review: Review = { id, kind, at: Date.now() / 1000, horizon: rec.horizon, decision: rec.decision, netR, justified, timing, missing, misleading: [...new Set(misleading)], regimeFit, waitBetterR, verdict };
    this.persist({ type: 'stf_review', review });
  }

  /* ───── ניהול סיכונים: עצירת מסחר ───── */
  private dayStart(t: number) {
    const tz = config.dailyPickTz;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
    return t - (+p.hour * 3600 + +p.minute * 60 + +p.second);
  }
  checkHalt() {
    if (!this.ready) return;
    if (this.monitor) { if (this.halt.active) this.persist({ type: 'stf_resume', at: Date.now() / 1000, auto: true }); return; } // מעקב בלבד — לא עוצרים
    const now = Date.now() / 1000, L = config.stf;
    if (this.halt.active && this.halt.until && now >= this.halt.until) { this.persist({ type: 'stf_resume', at: now, auto: true }); this.emit('resume', 'auto'); }
    if (this.halt.active) return;
    const cost = costPerTrade(config.research.costs);
    const done = this.trades().filter(x => x.o && x.o.result !== 'void' && x.o.exitTime > this.resumedAt).sort((a, b) => a.o!.exitTime - b.o!.exitTime);
    const net = (x: typeof done[number]) => x.o!.pnlR - cost / (Math.abs(x.f.price - (x.f.sl ?? x.f.price)) || 1);
    const today = done.filter(x => x.o!.exitTime >= this.dayStart(now));
    const dayR = today.reduce((s, x) => s + net(x), 0);
    let streak = 0; for (let i = done.length - 1; i >= 0 && net(done[i]) <= 0; i--) streak++;
    const lastN = done.slice(-L.degradeN), avgN = lastN.length ? lastN.reduce((s, x) => s + net(x), 0) / lastN.length : 0;
    const tomorrow = this.dayStart(now) + 86400 + 60;
    let halt: Halt | null = null;
    if (dayR <= -L.maxDailyLossR) halt = { active: true, reason: 'dailyLoss', since: now, until: tomorrow, p: { r: r2(dayR), max: L.maxDailyLossR } };
    else if (streak >= L.maxConsecLosses) halt = { active: true, reason: 'consecutive', since: now, until: tomorrow, p: { n: streak, max: L.maxConsecLosses } };
    else if (lastN.length >= L.degradeN && avgN <= L.degradeR) halt = { active: true, reason: 'degraded', since: now, until: null, p: { n: lastN.length, r: r2(avgN), min: L.degradeR } };
    if (halt) { this.persist({ type: 'stf_halt', halt }); this.emit('halt', halt); this.emit('changed'); }
  }
  resume() { if (!this.halt.active) return false; this.persist({ type: 'stf_resume', at: Date.now() / 1000 }); this.emit('resume', 'manual'); this.emit('changed'); return true; }

  /* ───── גרסאות ───── */
  setStudy(study: StfStudy) {
    this.persist({ type: 'stf_study', study });
    const prev = this.proposal();
    const P = study.proposal;
    if (P?.ok) {
      if (prev) this.persist({ type: 'stf_proposal', proposal: { ...prev, status: 'superseded' } });
      const id = `stf-${this.versions.length + 1}-p${Math.round(study.at) % 100000}`;
      this.persist({ type: 'stf_proposal', proposal: { id, createdAt: study.at, base: this.activeId, threshold: P.threshold, weights: P.weights, hist: P, status: 'testing' } satisfies Proposal });
    }
    this.emit('changed');
  }
  /** בדיקת דמו של ההצעה: החלטות שנרשמו מאז שנוצרה, עם תוצאה בפועל */
  proposalLive(p: Proposal) {
    const cost = costPerTrade(config.research.costs);
    const byF = new Map(this.trades().map(x => [x.f.id, x] as const));
    const outOf = (r: StfRec): number | null => {
      if (r.forecastId) { const x = byF.get(r.forecastId); if (!x?.o || x.o.result === 'void') return null; return x.o.pnlR - cost / (Math.abs(x.f.price - (x.f.sl ?? x.f.price)) || 1); }
      return this.shadowOut.get(r.id)?.netR ?? null;
    };
    let nA = 0, sA = 0, nP = 0, sP = 0, n = 0;
    for (const r of this.recs) {
      if (r.at < p.createdAt || r.alt?.id !== p.id) continue;
      const v = outOf(r); if (v == null) continue;
      n++;
      if (r.decision === 'APPROVED') { nA++; sA += v; }
      if (r.alt.decision === 'APPROVED') { nP++; sP += v; }
    }
    return { n, active: { n: nA, sumR: r2(sA) }, proposal: { n: nP, sumR: r2(sP) }, ready: n >= config.stf.demoMin && sP >= sA };
  }
  approveProposal(): { ok: boolean; error?: string } {
    const p = this.proposal();
    if (!p) return { ok: false, error: 'sf.noProposal' };
    const live = this.proposalLive(p);
    if (!live.ready) return { ok: false, error: 'sf.notReady' };
    const v: StfVersion = { ...this.versionOf(p), id: `stf-${this.versions.length + 1}`, createdAt: Date.now() / 1000, note: { key: 'sv.applied', p: { thr: p.threshold } } };
    this.persist({ type: 'stf_version', version: v });
    this.persist({ type: 'stf_active', id: v.id, at: Date.now() / 1000 });
    this.persist({ type: 'stf_proposal', proposal: { ...p, status: 'applied' } });
    this.emit('changed');
    return { ok: true };
  }
  rollback(id: string) {
    if (!this.versions.some(v => v.id === id)) return false;
    this.persist({ type: 'stf_active', id, at: Date.now() / 1000 });
    this.emit('changed');
    return true;
  }
}
