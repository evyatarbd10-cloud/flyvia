/* מנוע המחקר (Strategy Combination Engine + מחזור שיפור עצמי).
   רץ בשרת גם כשהאתר סגור. כל החישובים אמיתיים על נתוני נרות; שום מספר לא מומצא.
   מחזור: א׳ איסוף → ב׳ דפוסים מהעסקאות → ג׳ יצירת שילובים (בתקציב) → ד׳ בדיקה היסטורית (אימון)
          → ה׳ אימות + בדיקה על נתונים חדשים + Walk-Forward + יציבות → ו׳ השוואה לבסיס → ז׳ Forward בדמו (וירטואלי)
          → ח׳ המלצה לאישור המשתמש → ט׳ ממשיכים. האסטרטגיה הפעילה משתנה רק באישור ידני. */
import { EventEmitter } from 'node:events';
import type { Candle, Msg } from '../../shared/types';
import { ACTIVE_METHODS, computeFeatures, METHOD_KIND, REGIMES, type Features, type MethodId, type RegimeKind } from '../../shared/research/features';
import { backtest, costPerTrade, defKey, metrics, signalAt, passFilters, type Metrics, type StrategyDef, type Trade } from '../../shared/research/backtest';
import { benjaminiHochberg, blockBootstrapCI, mean, rng } from '../../shared/research/stats';
import type { ChangeLogEntry, Check, ForwardTrade, Hypothesis, Lesson, RegimeRow, RunSummary, StrategyRecord, StrategyStatus, TestedRow } from '../../shared/research/types';
import { config } from '../config';
import { newId, store, type Table } from '../store';
import type { MarketHub } from '../market';
import { scaleExpire, scaleStart, scaleStep, type ScaleState } from '../../shared/scaleout';
import { loadHistory, type ResearchTf } from './history';
import { runStfStudy } from './stfStudy';
import type { SmartFilter } from '../stf';
import { HORIZON_TF, makePick } from '../../shared/forecast';

const TFS: ResearchTf[] = ['5m', '15m', '1h'];
const TF_SEC: Record<ResearchTf, number> = { '5m': 300, '15m': 900, '1h': 3600 };
/** טווח זמן גבוה לאישור — כמו במנוע החי: 5m→15m, 15m→1h, 1h→4h */
const HTF_MULT: Record<ResearchTf, number> = { '5m': 3, '15m': 4, '1h': 4 };
/** תבניות יציאה. יחס סיכון/סיכוי לא יורד מתחת ל-1: לא "מנפחים" אחוז הצלחה ביעד קטן וסטופ גדול.
   scale = שלושה יעדים (1R/2R/3R, שליש בכל יעד, סטופ לכניסה אחרי TP1) — נבדק לצד יעד יחיד, עם אותה הגדרת הצלחה */
const EXITS = [{ slAtr: 1.5, rr: 1, scale: false }, { slAtr: 1.5, rr: 1.5, scale: false }, { slAtr: 1.5, rr: 2, scale: false }, { slAtr: 1.5, rr: 3, scale: true }];
/** השערות מהלילה הראשון (8–9.12): ספים שנקבעו מראש לפי מה שנראה בגרף — לא מכוונים לפי התוצאות */
const FILTERS = [
  { id: 'vol', f: { vol: 2 } },            // לא נכנסים כשהטווח של 4 הנרות האחרונים גדול פי 2 מהרגיל
  { id: 'exh', f: { exhaust: 2.5 } },      // לא נכנסים בכיוון תנועה של יותר מ-2.5 ATR ב-6 נרות (רדיפה)
  { id: 'both', f: { vol: 2, exhaust: 2.5 } },
] as const;
const MAX_BARS: Record<ResearchTf, number> = { '5m': 48, '15m': 32, '1h': 24 };
const WINDOW = 6;
const yieldLoop = () => new Promise(r => setImmediate(r));
const r3 = (v: number) => Math.round(v * 1000) / 1000;

interface Data { tf: ResearchTf; candles: Candle[]; F: Features; split: [number, number]; source: string }

export class ResearchEngine extends EventEmitter {
  strategies = new Map<string, StrategyRecord>();
  runs: RunSummary[] = [];
  lessons = new Map<string, Lesson>();
  forward = new Map<string, ForwardTrade[]>();
  log: ChangeLogEntry[] = [];
  /** שילובים שכבר נבדקו (מכל המחזורים) — לא חוזרים עליהם בלי סיבה */
  tested = new Map<string, { trainExp: number; valExp: number | null; at: number }>();
  running = false;
  progress: { phase: string; done: number; total: number } | null = null;
  lastError: string | null = null;
  nextRunAt: number | null = null;
  table: Table = 'research_events';
  private data: Partial<Record<ResearchTf, Data>> = {};
  private pending = new Map<string, { dir: 1 | -1; signalTime: number }>(); // כניסה בפתיחת הנר הבא
  private open = new Map<string, ForwardTrade & { bars: number }>();
  private version = 0;
  /** Smart Trade Filter: בדיקה היסטורית בכל מחזור, ובדיקת כל איתות של אסטרטגיה פעילה */
  stf: SmartFilter | null = null;

  constructor(private hub: MarketHub) { super(); }

  async init() {
    // טבלה ייעודית אם קיימת; אחרת — הטבלה הכללית הקיימת (בלי לחייב הרצת SQL)
    if (!(await store.probe('research_events'))) this.table = 'demo_events';
    const rows = (await store.load(this.table)).filter(r => this.table === 'research_events' || r.client_id === 'research');
    for (const r of rows) this.apply(r.payload, Date.parse(r.created_at) / 1000);
    this.hub.on('closed', (tf: string) => { if (tf === '5m' || tf === '15m' || tf === '1h') this.onClosed(tf); });
    if (config.research.enabled) {
      const every = config.research.intervalH * 3600_000;
      const last = this.runs.at(-1)?.finishedAt ?? 0;
      const first = Math.max(60_000, last * 1000 + every - Date.now()); // דקה אחרי עלייה, או בזמן המתוזמן
      this.nextRunAt = (Date.now() + first) / 1000;
      setTimeout(() => { this.run().catch(() => {}); setInterval(() => this.run().catch(() => {}), every); }, first);
    }
  }

  /* ───────── אחסון append-only ───────── */
  private async persist(payload: any) {
    const row = { id: newId(), created_at: new Date().toISOString(), client_id: this.table === 'demo_events' ? 'research' : null, payload };
    this.apply(payload, Date.now() / 1000);
    await store.append(this.table, row).catch(e => { this.lastError = `שמירת מחקר: ${e.message}`; });
  }
  private apply(p: any, at: number) {
    switch (p?.type) {
      case 'run': {
        const run = p.run as RunSummary;
        this.runs.push(run);
        for (const t of run.tested) {
          const k = `${t.key}`; const prev = this.tested.get(k);
          if (!prev || prev.at < run.finishedAt) this.tested.set(k, { trainExp: t.trainExp, valExp: t.valExp, at: run.finishedAt });
        }
        this.addLog(run.finishedAt, 'run', { key: 'lg.run', p: { n: run.counts.combos, saved: run.counts.saved, fwd: run.counts.forward } });
        break;
      }
      case 'strategy': {
        const s = p.strategy as StrategyRecord;
        this.strategies.set(s.id, s);
        this.version = Math.max(this.version, s.version);
        this.addLog(s.createdAt, 'strategy', { key: 'lg.strategy', p: { v: s.version, key: s.key, st: s.status } });
        break;
      }
      case 'status': {
        const s = this.strategies.get(p.strategyId);
        if (s) { s.status = p.status; s.reason = p.reason ?? null; }
        this.addLog(p.at ?? at, 'status', { key: 'lg.status', p: { v: s?.version ?? '?', st: p.status } });
        break;
      }
      case 'forward_open': {
        const t = p.trade as ForwardTrade;
        this.open.set(t.strategyId, { ...t, bars: 0 });
        break;
      }
      case 'forward_tp': {
        const o = this.open.get(p.strategyId);
        if (o) Object.assign(o, { tpHits: p.tpHits, stop: p.stop, realized: p.realized });
        break;
      }
      case 'forward_close': {
        const t = p.trade as ForwardTrade;
        this.open.delete(t.strategyId);
        this.forward.set(t.strategyId, [...(this.forward.get(t.strategyId) || []), t]);
        break;
      }
      case 'lesson': this.lessons.set(p.lesson.forecastId, p.lesson); break;
      case 'approval': this.addLog(p.at ?? at, 'approval', { key: 'lg.' + p.action, p: { v: this.strategies.get(p.strategyId)?.version ?? '?' } }); break;
    }
  }
  private addLog(at: number, kind: string, text: Msg) { this.log.push({ at, kind, text }); if (this.log.length > 500) this.log.shift(); }

  /* ───────── מחזור מחקר ───────── */
  async run(): Promise<RunSummary | null> {
    if (this.running) return null;
    this.running = true; this.lastError = null;
    const t0 = Date.now();
    const runId = newId();
    const C = config.research, costs = C.costs;
    try {
      // א׳ — איסוף נתונים
      this.progress = { phase: 'collect', done: 0, total: 1 };
      for (const tf of TFS) {
        const h = await loadHistory(tf);
        if (h.error && !h.candles.length) throw new Error(h.error);
        await yieldLoop();
        const F = computeFeatures(h.candles, TF_SEC[tf], HTF_MULT[tf]);
        const span = F.n - F.warm;
        if (span < 2000) throw new Error(`אין מספיק נתונים היסטוריים (${tf}: ${F.n} נרות)`);
        this.data[tf] = { tf, candles: h.candles, F, split: [F.warm + Math.floor(span * 0.6), F.warm + Math.floor(span * 0.8)], source: h.source };
      }

      // ב׳ — דפוסים מעסקאות שהסתיימו → השערות
      this.progress = { phase: 'patterns', done: 0, total: 1 };
      const hypotheses = this.hypothesesFromLessons();

      // ג׳ — יצירת שילובים בתקציב
      this.progress = { phase: 'generate', done: 0, total: 1 };
      const combos = this.generate(C.budget, hypotheses);

      // ד׳ — בדיקה היסטורית על נתוני האימון בלבד
      const rows: (TestedRow & { def: StrategyDef; trainM: Metrics })[] = [];
      let backtests = 0;
      this.progress = { phase: 'backtest', done: 0, total: combos.length };
      for (const [ci, combo] of combos.entries()) {
        let best: { def: StrategyDef; m: Metrics; tf: ResearchTf } | null = null;
        const variants: { def: StrategyDef; m: Metrics; tf: ResearchTf }[] = [];
        for (const tf of TFS) {
          const D = this.data[tf]!;
          for (const ex of EXITS) {
            const def: StrategyDef = { ...combo, tf, slAtr: ex.slAtr, rr: ex.rr, ...(ex.scale ? { scale: true } : {}), window: WINDOW, maxBars: MAX_BARS[tf] };
            const m = metrics(backtest(D.F, def, costs, D.F.warm, D.split[0]));
            backtests++;
            variants.push({ def, m, tf });
            if (m.n >= 30 && (!best || m.expectancy > best.m.expectancy)) best = { def, m, tf };
          }
        }
        const pick = best ?? variants.sort((a, b) => b.m.n - a.m.n)[0];
        rows.push({
          key: defKey(combo), size: combo.methods.length, ordered: combo.ordered, regime: combo.regime ? `${combo.regime.kind}:${REGIMES[combo.regime.kind][combo.regime.value]}` : null,
          tf: pick.tf, slAtr: pick.def.slAtr, rr: pick.def.rr, trainN: pick.m.n, trainExp: pick.m.expectancy, trainWin: pick.m.winRate, p: pick.m.p, fdr: false,
          valN: null, valExp: null, valWin: null, outcome: 'rejected', reason: best ? '' : 'rs.fewTrades', def: pick.def, trainM: pick.m,
          // כל הווריאנטים נספרים בתיקון להשוואות מרובות
          ...{ _variants: variants.map(v => v.m.n >= 20 ? v.m.p : 1) },
        } as any);
        this.progress = { phase: 'backtest', done: ci + 1, total: combos.length };
        if (ci % 5 === 4) await yieldLoop();
      }

      // תיקון Benjamini–Hochberg על כל הבדיקות של המחזור (כולל כל תבניות היציאה וטווחי הזמן)
      const allP: number[] = [], owner: number[] = [];
      rows.forEach((r: any, i) => r._variants.forEach((p: number) => { allP.push(p); owner.push(i); }));
      const sig = benjaminiHochberg(allP, 0.1);
      rows.forEach((r: any, i) => {
        r.fdr = sig.some((s, j) => s && owner[j] === i && allP[j] === r.p);
        delete r._variants;
      });

      // ה׳ — אימות על נתונים שלא שימשו לבחירה
      this.progress = { phase: 'validate', done: 0, total: rows.length };
      const promoted: typeof rows = [];
      for (const r of rows) {
        if (r.reason) continue;
        if (r.trainExp <= 0) { r.reason = 'rs.trainNeg'; continue; }
        const D = this.data[r.def.tf]!;
        const v = metrics(backtest(D.F, r.def, costs, D.split[0], D.split[1]));
        r.valN = v.n; r.valExp = v.expectancy; r.valWin = v.winRate;
        if (v.n < 15) { r.reason = 'rs.valFew'; continue; }
        if (v.expectancy <= 0) { r.reason = 'rs.valNeg'; continue; }
        promoted.push(r);
      }
      // רק המובילים באימות ממשיכים לבדיקה הסופית — מגביל את מספר ה"הצצות" בנתוני הבדיקה
      promoted.sort((a, b) => (b.valExp! - a.valExp!));
      const toTest = promoted.slice(0, 12);
      promoted.slice(12).forEach(r => { r.reason = 'rs.notTop'; });

      // ו׳ — בדיקה סופית, Walk-Forward, יציבות, השוואה לבסיס
      let saved = 0, fwd = 0;
      for (const [i, r] of toTest.entries()) {
        this.progress = { phase: 'compare', done: i, total: toTest.length };
        const rec = this.evaluate(r.def, runId, r.fdr, r.trainM);
        r.outcome = 'saved'; r.reason = rec.status === 'forward' ? 'rs.forward' : rec.status === 'rejected' ? 'rs.failedChecks' : 'rs.research';
        const prev = [...this.strategies.values()].filter(s => s.key === rec.key && s.def.tf === rec.def.tf).sort((a, b) => b.version - a.version)[0];
        rec.parentId = prev?.id ?? null;
        // אסטרטגיה שכבר בבדיקת Forward/פעילה — לא מאפסים לה את הסטטוס
        if (prev && ['forward', 'awaiting_approval', 'active'].includes(prev.status) && rec.status !== 'rejected') rec.status = prev.status;
        if (rec.status === 'rejected') { r.outcome = 'rejected'; r.reason = 'rs.failedChecks'; continue; } // נשמר רק בסיכום המחזור — חוסך מקום
        await this.persist({ type: 'strategy', strategy: rec });
        saved++; if (rec.status === 'forward') fwd++;
        await yieldLoop();
      }

      // ט׳ — השערות המסננים: אותן אסטרטגיות, אותה יציאה, עם ובלי מסנן
      this.progress = { phase: 'filters', done: 0, total: FILTERS.length };
      const study = this.filterStudy(toTest.map(r => r.def));
      let extraLooks = 0;
      for (const fh of study.hyps) {
        if (fh.verdict !== 'supported') continue;
        // מסנן שהוכיח את עצמו באימות ובבדיקה — הגרסאות המסוננות הטובות ביותר עוברות הערכה מלאה (עם כל התנאים)
        for (const d of study.promote[fh.id] || []) {
          const rec = this.evaluate(d, runId, false);
          extraLooks++;
          if (rec.status === 'rejected') continue;
          const prev = [...this.strategies.values()].filter(x => x.key === rec.key && x.def.tf === rec.def.tf).sort((a, b) => b.version - a.version)[0];
          rec.parentId = prev?.id ?? null;
          if (prev && ['forward', 'awaiting_approval', 'active'].includes(prev.status)) rec.status = prev.status;
          await this.persist({ type: 'strategy', strategy: rec });
          saved++; if (rec.status === 'forward') fwd++;
        }
      }

      // י׳ — Smart Trade Filter: המנוע החי עצמו, נר אחרי נר על נתוני העבר, עם ובלי כל מסנן
      if (this.stf) {
        this.progress = { phase: 'stf', done: 0, total: 3 };
        try {
          const trail = config.trail.pips > 0 ? config.trail.pips * config.trail.pip : 0;
          const s = await runStfStudy(Object.fromEntries(TFS.map(tf => [tf, this.data[tf]!.candles])), this.stf.active(), costPerTrade(costs), trail, (d, t) => { this.progress = { phase: 'stf', done: d, total: t }; });
          this.stf.setStudy(s);
        } catch (e: any) { console.error('stf study', e.message); }
      }

      // ז׳–ח׳: Forward רץ ברקע על נרות חיים; בדיקת קידום לאישור
      for (const s of this.strategies.values()) await this.checkForward(s);

      const run: RunSummary = {
        id: runId, startedAt: t0 / 1000, finishedAt: Date.now() / 1000, durationMs: Date.now() - t0,
        source: this.data['15m']!.source,
        ranges: TFS.map(tf => { const D = this.data[tf]!; return { tf, from: D.F.time[D.F.warm], to: D.F.time[D.F.n - 1], bars: D.F.n, split: [D.F.time[D.split[0]], D.F.time[D.split[1]]] as [number, number] }; }),
        costs, budget: C.budget,
        tested: rows.map(({ def, trainM, ...t }) => ({ ...t, trainExp: r3(t.trainExp), valExp: t.valExp == null ? null : r3(t.valExp), p: r3(t.p) })),
        counts: { combos: combos.length, backtests, validated: promoted.length, saved, forward: fwd, rejected: rows.length - saved },
        methodLift: this.methodLift(rows),
        hypotheses: [...this.markHypotheses(hypotheses, rows), ...study.hyps],
        conclusions: [], testLooks: toTest.length + extraLooks, error: null,
      };
      run.conclusions = this.conclusions(run);
      await this.persist({ type: 'run', run });
      this.nextRunAt = Date.now() / 1000 + C.intervalH * 3600;
      this.emit('changed');
      return run;
    } catch (e: any) {
      this.lastError = e?.message || String(e);
      console.error('research run', this.lastError);
      return null;
    } finally {
      this.running = false; this.progress = null;
    }
  }

  /** הערכה מלאה של אסטרטגיה אחת: אימון/אימות/בדיקה, Walk-Forward, יציבות, בסיס, מצבי שוק, תנאי אישור */
  evaluate(def: StrategyDef, runId: string, fdr: boolean, trainM?: Metrics): StrategyRecord {
    const D = this.data[def.tf]!, F = D.F, costs = config.research.costs, K = config.research.criteria;
    const [a, b] = D.split;
    const trTr = backtest(F, def, costs, F.warm, a), vaTr = backtest(F, def, costs, a, b), teTr = backtest(F, def, costs, b, F.n);
    const train = trainM ?? metrics(trTr), val = metrics(vaTr), test = metrics(teTr, true);
    const oos = metrics([...vaTr, ...teTr], true), all = metrics([...trTr, ...vaTr, ...teTr], true);

    // Walk-Forward: בכל קיפול בוחרים תבנית יציאה רק לפי העבר, ובודקים על הקטע הבא
    const span = F.n - F.warm, K_F = 6, seg = (k: number) => F.warm + Math.floor(span * k / K_F);
    const folds: { n: number; exp: number }[] = [];
    for (let k = 1; k < K_F; k++) {
      let bestEx = EXITS[0], bestExp = -Infinity;
      for (const ex of EXITS) { const m = metrics(backtest(F, { ...def, ...ex }, costs, F.warm, seg(k))); if (m.n >= 20 && m.expectancy > bestExp) { bestExp = m.expectancy; bestEx = ex; } }
      const m = metrics(backtest(F, { ...def, ...bestEx }, costs, seg(k), seg(k + 1)));
      folds.push({ n: m.n, exp: m.expectancy });
    }
    const wfPos = folds.filter(f => f.n >= 5 && f.exp > 0).length;

    // יציבות: שינוי קטן בפרמטרים (על אימון+אימות) — האם התוצאה נשארת חיובית
    const variants = [
      { label: 'SL×0.8', d: { slAtr: def.slAtr * 0.8 } }, { label: 'SL×1.2', d: { slAtr: def.slAtr * 1.2 } },
      { label: 'RR−0.25', d: { rr: Math.max(1, def.rr - 0.25) } }, { label: 'RR+0.25', d: { rr: def.rr + 0.25 } },
      { label: `W${def.window - 2}`, d: { window: def.window - 2 } }, { label: `W${def.window + 2}`, d: { window: def.window + 2 } },
    ].map(v => { const m = metrics(backtest(F, { ...def, ...v.d }, costs, F.warm, b)); return { label: v.label, n: m.n, exp: m.expectancy }; });
    const robustShare = variants.filter(v => v.n >= 20 && v.exp > 0).length / variants.length;

    // אסטרטגיות בסיס על אותה תקופת בדיקה: כניסות אקראיות (אותה כמות ואותן יציאות) ומגמת EMA בלבד
    const random = this.randomBaseline(F, def, b, F.n, Math.max(30, test.n));
    const emaM = metrics(backtest(F, { ...def, methods: ['ema'], ordered: false, regime: null }, costs, b, F.n));
    const emaExp = emaM.n >= 20 ? emaM.expectancy : null;
    const beats = test.n >= 20 && test.expectancy > random && (emaExp == null || test.expectancy > emaExp);

    // ביצועים לפי מצב שוק (על כל התקופה)
    const allTr = [...trTr, ...vaTr, ...teTr];
    const regimes: RegimeRow[] = [];
    (Object.keys(REGIMES) as RegimeKind[]).forEach((kind, ki) => REGIMES[kind].forEach((value, vi) => {
      const xs = allTr.filter(t => t.regime[ki] === vi);
      if (xs.length) regimes.push({ kind, value, n: xs.length, winRate: xs.filter(t => t.pnl > 0).length / xs.length, exp: r3(mean(xs.map(t => t.r))) });
    }));

    const checks: Check[] = [
      { id: 'winRate', ok: test.n >= 20 ? (test.winRate ?? 0) >= K.minWinRate : null, value: pct(test.winRate), target: `≥ ${(K.minWinRate * 100).toFixed(1)}%` },
      { id: 'pf', ok: test.n >= 20 ? (test.pf ?? 0) >= K.minPF : null, value: test.pf == null ? '∞' : String(test.pf), target: `≥ ${K.minPF}` },
      { id: 'expectancy', ok: oos.n >= 20 ? oos.expectancy > 0 && oos.expCI[0] > 0 : null, value: `${oos.expectancy}R [${oos.expCI[0]}, ${oos.expCI[1]}]`, target: '> 0 (רווח סמך)' },
      { id: 'sample', ok: all.n >= K.minTrades, value: String(all.n), target: `≥ ${K.minTrades}` },
      { id: 'drawdown', ok: all.maxDD <= K.maxDD, value: `${all.maxDD}R`, target: `≤ ${K.maxDD}R` },
      { id: 'oos', ok: val.n >= 15 && test.n >= 15 ? val.expectancy > 0 && test.expectancy > 0 : null, value: `${val.expectancy} / ${test.expectancy}`, target: '> 0 / > 0' },
      { id: 'walkForward', ok: wfPos / folds.length >= K.minWfShare, value: `${wfPos}/${folds.length}`, target: `≥ ${Math.round(K.minWfShare * 100)}%` },
      { id: 'robust', ok: robustShare >= K.minRobust, value: `${Math.round(robustShare * 100)}%`, target: `≥ ${Math.round(K.minRobust * 100)}%` },
      { id: 'baseline', ok: test.n >= 20 ? beats : null, value: `${test.expectancy} מול ${r3(random)}${emaExp != null ? ` / ${emaExp}` : ''}`, target: 'מעל הבסיס' },
      { id: 'fdr', ok: fdr, value: fdr ? 'כן' : 'לא', target: 'מובהק אחרי תיקון' },
      { id: 'forward', ok: null, value: null, target: `≥ ${K.forwardMin} עסקאות, תוחלת > 0` },
    ];
    const backtestOk = checks.filter(c => c.id !== 'forward').every(c => c.ok === true);
    const promising = oos.n >= 20 && oos.expectancy > 0 && val.expectancy > 0 && test.expectancy > 0;
    const status: StrategyStatus = backtestOk ? 'forward' : promising ? 'research' : 'rejected';
    const failed = checks.filter(c => c.id !== 'forward' && c.ok !== true).map(c => c.id);
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const score = Math.round(100 * (
      0.3 * clamp(oos.expectancy / 0.3) + 0.15 * clamp(((oos.pf ?? 3) - 1) / 1) + 0.2 * (wfPos / folds.length)
      + 0.2 * clamp(oos.n / 150) * (fdr ? 1 : 0.5) * clamp(1 - oos.p) + 0.15 * clamp(1 - all.maxDD / K.maxDD)));

    let cum = 0;
    const curve = [...trTr.map(t => [t, 0] as const), ...vaTr.map(t => [t, 1] as const), ...teTr.map(t => [t, 2] as const)]
      .map(([t, s]) => ({ t: F.time[t.exitIdx], r: Math.round((cum += t.r) * 100) / 100, seg: s }));
    const step = Math.max(1, Math.ceil(curve.length / 80));

    return {
      id: newId(), version: ++this.version, key: defKey(def), def, createdAt: Date.now() / 1000, runId, parentId: null,
      status, reason: failed.length ? { key: 'rs.failed', p: { list: failed.join(', ') } } : null,
      source: D.source, range: { from: F.time[F.warm], to: F.time[F.n - 1], bars: F.n },
      train, val, test, oos, all,
      wf: { folds, positive: wfPos, total: folds.length }, robust: { variants, share: r3(robustShare) },
      baseline: { random: r3(random), ema: emaExp, beats }, regimes, fdr,
      overfit: train.expectancy > 0 ? r3(test.expectancy / train.expectancy) : null,
      checks, score, curve: curve.filter((_, i) => i % step === 0 || i === curve.length - 1),
    };
  }

  /** כניסות אקראיות באותה תקופה, אותה כמות ואותן יציאות — ממוצע על 20 חזרות */
  private randomBaseline(F: Features, def: StrategyDef, from: number, to: number, count: number) {
    const cost = costPerTrade(config.research.costs), out: number[] = [];
    for (let rep = 0; rep < 20; rep++) {
      const r = rng(1000 + rep);
      for (let k = 0; k < count; k++) {
        const i = from + Math.floor(r() * (to - from - def.maxBars - 2));
        const dir = r() < 0.5 ? 1 : -1, a = F.atr[i], e = i + 1, entry = F.open[e], risk = def.slAtr * a;
        if (!(risk > 0)) continue;
        const sl = entry - dir * risk, tp = entry + dir * risk * def.rr;
        let exit = F.close[Math.min(to - 1, i + def.maxBars)];
        if (def.scale) {
          const S = scaleStart(dir, entry, sl, [entry + dir * risk * def.rr / 3, entry + dir * risk * def.rr * 2 / 3, tp]);
          for (let j = e; j <= i + def.maxBars && j < to && !S.done; j++) scaleStep(S, F.high[j], F.low[j]);
          scaleExpire(S, exit);
          out.push((S.realized - cost) / risk);
          continue;
        }
        for (let j = e; j <= i + def.maxBars && j < to; j++) {
          if (dir === 1 ? F.low[j] <= sl : F.high[j] >= sl) { exit = sl; break; }
          if (dir === 1 ? F.high[j] >= tp : F.low[j] <= tp) { exit = tp; break; }
        }
        out.push(((exit - entry) * dir - cost) / risk);
      }
    }
    return mean(out);
  }

  /** ג׳ — בחירת שילובים למחזור, בתקציב קבוע: קודם בודדים, אחר כך זוגות, ואז הרחבה של המובילים + חקירה אקראית */
  private generate(budget: number, hyps: Hypothesis[]): Omit<StrategyDef, 'tf' | 'slAtr' | 'rr' | 'window' | 'maxBars'>[] {
    const out: Omit<StrategyDef, 'tf' | 'slAtr' | 'rr' | 'window' | 'maxBars'>[] = [];
    const seen = new Set<string>();
    const add = (methods: MethodId[], ordered = false, regime: StrategyDef['regime'] = null) => {
      if (out.length >= budget) return;
      if (!methods.some(m => METHOD_KIND[m] !== 'filter')) return; // חייבת לפחות שיטה אחת שקובעת כיוון
      if (new Set(methods).size !== methods.length) return;
      const d = { methods, ordered, regime };
      const k = defKey(d);
      if (seen.has(k) || this.tested.has(k)) return;
      seen.add(k); out.push(d);
    };
    const score = (k: string) => this.tested.get(k)?.valExp ?? this.tested.get(k)?.trainExp ?? -Infinity;
    const exploreShare = Math.floor(budget * 0.2);
    const core = budget - exploreShare;
    const M = [...ACTIVE_METHODS];
    const focus = new Set(hyps.flatMap(h => h.methods));
    // 1. כל שיטה בנפרד
    for (const m of M) add([m]);
    // 2. זוגות — קודם אלה שכוללים שיטות מההשערות ושיטות שהצליחו לבד
    const single = (m: MethodId) => score(m);
    const pairs: MethodId[][] = [];
    for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) pairs.push([M[i], M[j]]);
    pairs.sort((x, y) => (+focus.has(y[0]) + +focus.has(y[1]) - +focus.has(x[0]) - +focus.has(x[1])) || (single(y[0]) + single(y[1]) - single(x[0]) - single(x[1])));
    for (const p of pairs) { if (out.length >= core * 0.5) break; add(p); }
    // 3. שלשות ורביעיות: הרחבה של השילובים המובילים עד עכשיו
    const top = [...this.tested.entries()].filter(([k]) => !k.includes('>') && !k.includes('@') && !k.includes('|')).sort((x, y) => (y[1].valExp ?? y[1].trainExp) - (x[1].valExp ?? x[1].trainExp)).slice(0, 12).map(([k]) => k.split('+') as MethodId[]);
    for (const base of top) for (const m of M) { if (out.length >= core * 0.8) break; if (base.length < 4 && !base.includes(m)) add([...base, m]); }
    // 4. סדר הופעה: לשילובי אירועים מובילים — כל הסדרים האפשריים
    for (const base of top.filter(b => b.length >= 2 && b.length <= 3 && b.every(m => METHOD_KIND[m] === 'event')).slice(0, 3)) for (const perm of permutations(base)) add(perm, true);
    // 5. אסטרטגיה לכל מצב שוק: המובילים, מוגבלים למצב אחד
    for (const base of top.slice(0, 2)) (Object.keys(REGIMES) as RegimeKind[]).forEach(kind => REGIMES[kind].forEach((_, v) => { if (out.length < core) add(base, false, { kind, value: v }); }));
    // אם כל השלבים מוצו — משלימים בזוגות
    for (const p of pairs) { if (out.length >= core) break; add(p); }
    // 6. חקירה אקראית (מונעת היתקעות על מה שכבר נראה טוב)
    const r = rng(Math.floor(Date.now() / 3600_000));
    for (let tries = 0; out.length < budget && tries < 2000; tries++) {
      const size = 2 + Math.floor(r() * 3), pick: MethodId[] = [];
      while (pick.length < size) { const m = M[Math.floor(r() * M.length)]; if (!pick.includes(m)) pick.push(m); }
      add(pick);
    }
    // כשהכול כבר נבדק — בודקים מחדש את המובילים עם נתונים חדשים
    if (!out.length) for (const base of top.slice(0, budget)) { const d = { methods: base, ordered: false, regime: null }; out.push(d); }
    return out;
  }

  /** השערות המסננים. ההחלטה (תומך/לא) נדרשת גם באימות וגם בבדיקה; גרסאות לקידום נבחרות לפי האימות בלבד.
      בסיסים: האסטרטגיות שהגיעו לבדיקה במחזור הזה + שילוב שדומה למנוע החי (BOS + EMA + טווח גבוה) */
  private filterStudy(bases: StrategyDef[]) {
    const costs = config.research.costs;
    const proxy: StrategyDef[] = TFS.map(tf => ({ methods: ['bos', 'ema', 'mtf'] as MethodId[], ordered: false, regime: null, tf, slAtr: 1.5, rr: 2, window: WINDOW, maxBars: MAX_BARS[tf] }));
    const all = [...bases.filter(d => !d.filters), ...proxy];
    const hyps: Hypothesis[] = [], promote: Record<string, StrategyDef[]> = {};
    for (const fx of FILTERS) {
      const rows: { d: StrategyDef; f: StrategyDef; proxy: boolean; bv: Metrics; fv: Metrics; bt: Metrics; ft: Metrics }[] = [];
      for (const [i, d] of all.entries()) {
        const D = this.data[d.tf]!, [a, b] = D.split;
        const f: StrategyDef = { ...d, filters: { ...fx.f } };
        const m = (x: StrategyDef, from: number, to: number) => metrics(backtest(D.F, x, costs, from, to));
        const bv = m(d, a, b), fv = m(f, a, b);
        if (bv.n < 15 || fv.n < 10) continue;
        rows.push({ d, f, proxy: i >= all.length - proxy.length, bv, fv, bt: m(d, b, D.F.n), ft: m(f, b, D.F.n) });
      }
      const ok = rows.filter(r => r.bt.n >= 10 && r.ft.n >= 5);
      const better = rows.filter(r => r.fv.expectancy > r.bv.expectancy).length;
      const dv = rows.length ? mean(rows.map(r => r.fv.expectancy - r.bv.expectancy)) : 0;
      const dt = ok.length ? mean(ok.map(r => r.ft.expectancy - r.bt.expectancy)) : 0;
      const dw = ok.length ? mean(ok.map(r => (r.ft.winRate ?? 0) - (r.bt.winRate ?? 0))) : 0;
      const nb = rows.reduce((x, r) => x + r.bv.n, 0), nf = rows.reduce((x, r) => x + r.fv.n, 0);
      const verdict: Hypothesis['verdict'] = rows.length < 3 ? 'mixed' : better / rows.length >= 0.6 && dv > 0 && dt > 0 ? 'supported' : dv <= 0 && dt <= 0 ? 'rejected' : 'mixed';
      const px = ok.filter(r => r.proxy);
      hyps.push({
        id: 'h-filter-' + fx.id, source: 'filters', methods: [], status: rows.length ? 'tested' : 'pending', verdict,
        text: { key: 'hy.f.' + fx.id },
        result: rows.length ? { key: 'hy.f.result', p: {
          n: rows.length, b: better, dv: r3(dv), dt: r3(dt), dw: Math.round(dw * 1000) / 10, cut: nb ? Math.round((1 - nf / nb) * 100) : 0,
          px: px.length ? px.map(r => `${r.d.tf}: ${r3(r.bt.expectancy)}R→${r3(r.ft.expectancy)}R`).join(', ') : '—',
          v: 'hy.v.' + verdict,
        } } : null,
      });
      promote['h-filter-' + fx.id] = rows.filter(r => !r.proxy && r.fv.n >= 15 && r.fv.expectancy > r.bv.expectancy).sort((x, y) => y.fv.expectancy - x.fv.expectancy).slice(0, 3).map(r => r.f);
    }
    return { hyps, promote };
  }

  /** תרומת כל שיטה: תוחלת ממוצעת באימון של שילובים שכוללים אותה מול שילובים בגודל דומה שלא */
  private methodLift(rows: { def: StrategyDef; trainExp: number; trainN: number }[]) {
    const ok = rows.filter(r => r.trainN >= 30);
    return ACTIVE_METHODS.map(m => {
      const w = ok.filter(r => r.def.methods.includes(m)), wo = ok.filter(r => !r.def.methods.includes(m));
      const we = w.length ? mean(w.map(r => r.trainExp)) : 0, woe = wo.length ? mean(wo.map(r => r.trainExp)) : 0;
      return { method: m, n: w.length, withExp: r3(we), withoutExp: r3(woe), lift: r3(we - woe) };
    }).sort((a, b) => b.lift - a.lift);
  }

  /** ב׳ — השערות מתוך ניתוח העסקאות שהסתיימו (מתאם — לא סיבתיות; נבדק בשילובים) */
  private hypothesesFromLessons(): Hypothesis[] {
    const L = [...this.lessons.values()], losses = L.filter(l => l.pnlR <= 0);
    const out: Hypothesis[] = [];
    const share = (f: (l: Lesson) => boolean) => losses.length ? losses.filter(f).length / losses.length : 0;
    if (losses.length >= 8 && share(l => l.againstHtf === true) >= 0.5)
      out.push({ id: 'h-htf', source: 'lessons', text: { key: 'hy.htf', p: { s: Math.round(share(l => l.againstHtf === true) * 100), n: losses.length } }, methods: ['mtf', 'ema'], status: 'pending', result: null });
    if (losses.length >= 8 && share(l => l.entryTiming === 'early') >= 0.4)
      out.push({ id: 'h-early', source: 'lessons', text: { key: 'hy.early', p: { s: Math.round(share(l => l.entryTiming === 'early') * 100), n: losses.length } }, methods: ['candle', 'choch'], status: 'pending', result: null });
    if (losses.length >= 8 && share(l => l.stopVerdict === 'tight') >= 0.4)
      out.push({ id: 'h-tight', source: 'lessons', text: { key: 'hy.tight', p: { s: Math.round(share(l => l.stopVerdict === 'tight') * 100), n: losses.length } }, methods: ['atr'], status: 'pending', result: null });
    const lift = this.runs.at(-1)?.methodLift?.filter(x => x.n >= 5 && x.lift > 0).slice(0, 2) || [];
    for (const x of lift) out.push({ id: 'h-lift-' + x.method, source: 'combos', text: { key: 'hy.lift', p: { m: x.method, l: x.lift } }, methods: [x.method], status: 'pending', result: null });
    return out;
  }
  private markHypotheses(hs: Hypothesis[], rows: { def: StrategyDef; valExp: number | null }[]) {
    return hs.map(h => {
      const rel = rows.filter(r => h.methods.some(m => r.def.methods.includes(m)) && r.valExp != null);
      return rel.length
        ? { ...h, status: 'tested' as const, result: { key: 'hy.result', p: { n: rel.length, pos: rel.filter(r => r.valExp! > 0).length, exp: r3(mean(rel.map(r => r.valExp!))) } } }
        : h;
    });
  }

  private conclusions(run: RunSummary): Msg[] {
    const C = config.research.criteria, out: Msg[] = [];
    const strat = [...this.strategies.values()].filter(s => s.runId === run.id);
    const best = [...this.strategies.values()].filter(s => s.status !== 'rejected' && s.status !== 'retired').sort((a, b) => b.score - a.score)[0];
    const passing = strat.filter(s => s.status === 'forward');
    out.push({ key: 'rc.tested', p: { n: run.counts.combos, b: run.counts.backtests, v: run.counts.validated } });
    if (!passing.length) out.push({ key: 'rc.noEdge', p: { t: Math.round(C.minWinRate * 100) } });
    else out.push({ key: 'rc.forward', p: { n: passing.length } });
    if (best) out.push({ key: 'rc.best', p: { k: best.key, tf: best.def.tf, w: pct(best.test.winRate), e: best.test.expectancy, n: best.test.n } });
    const top = run.methodLift[0], low = run.methodLift.at(-1);
    if (top && top.n >= 5) out.push({ key: 'rc.topMethod', p: { m: top.method, l: top.lift } });
    if (low && low.n >= 5) out.push({ key: 'rc.lowMethod', p: { m: low.method, l: low.lift } });
    const valPass = run.tested.filter(t => t.valExp != null && t.valExp > 0).length, trainPass = run.tested.filter(t => t.trainExp > 0 && t.trainN >= 30).length;
    if (trainPass) out.push({ key: 'rc.decay', p: { a: trainPass, b: valPass } });
    const ordered = run.tested.filter(t => t.ordered);
    if (ordered.length >= 2) {
      const exps = ordered.map(t => t.trainExp);
      out.push({ key: 'rc.order', p: { n: ordered.length, min: r3(Math.min(...exps)), max: r3(Math.max(...exps)) } });
    }
    if (best) {
      const rg = best.regimes.filter(x => x.n >= 20).sort((a, b) => b.exp - a.exp)[0];
      if (rg) out.push({ key: 'rc.regime', p: { k: best.key, r: `${rg.kind}:${rg.value}`, e: rg.exp, n: rg.n } });
    }
    return out;
  }

  /* ───────── Forward: בדיקה וירטואלית על נרות חיים (חשבון דמו של המחקר) ───────── */
  liveStrategies() { return [...this.strategies.values()].filter(s => ['forward', 'awaiting_approval', 'active'].includes(s.status)); }

  private onClosed(tf: ResearchTf) {
    const live = this.liveStrategies().filter(s => s.def.tf === tf);
    if (!live.length) return;
    const st = this.hub.status();
    if (!st.connected) return;
    const candles = (this.hub.candles[tf] || []).filter(k => k.complete).slice(-700);
    if (candles.length < 300) return;
    const F = computeFeatures(candles, TF_SEC[tf], HTF_MULT[tf]), i = F.n - 1;
    for (const s of live) {
      // 1. כניסה שממתינה — בפתיחת הנר שנסגר עכשיו (כמו בבדיקה ההיסטורית)
      const pend = this.pending.get(s.id);
      if (pend && !this.open.has(s.id)) {
        this.pending.delete(s.id);
        const a = F.atr[i - 1], entry = F.open[i], risk = s.def.slAtr * a;
        if (risk > 0) {
          const d = pend.dir, tp = entry + d * risk * s.def.rr;
          const t: ForwardTrade = { strategyId: s.id, dir: d, signalTime: pend.signalTime, entryTime: F.time[i], exitTime: null, entry, exit: null, sl: entry - d * risk, tp, result: null, pnl: null, r: null,
            ...(s.def.scale ? { tps: [entry + d * risk * s.def.rr / 3, entry + d * risk * s.def.rr * 2 / 3, tp] as [number, number, number], tpHits: 0, stop: entry - d * risk, realized: 0 } : {}) };
          // Smart Trade Filter: גם אסטרטגיה מאושרת לא נכנסת לבד. ה-Forward ממשיך למדוד את האסטרטגיה כפי שנבדקה, וההחלטה נשמרת לצידה
          if (this.stf) {
            const hz = tf as '5m' | '15m' | '1h', A = this.hub.analyses[hz], H = this.hub.analyses[HORIZON_TF[hz].htf];
            const eng = A && H ? makePick(hz, A, H) : null;
            if (A) {
              const g = this.stf.gate({ source: 'strategy', strategyId: s.id, horizon: hz, tf, htf: HORIZON_TF[hz].htf, dir: d, price: entry, time: A.time, entry: [entry, entry], sl: t.sl, tps: t.tps ?? [entry + d * risk, tp, entry + d * risk * (s.def.rr + 1)], rr: s.def.rr,
                score: eng && (eng.f.direction === 'LONG' ? 1 : -1) === d ? eng.f.score : 0, quality: eng?.f.quality ?? 0, factors: eng?.f.factors ?? [], legacyFails: [] }, A, H ?? null);
              t.stf = { decision: g.r.decision, score: g.r.score, fails: g.r.fails, waits: g.r.waits };
            }
          }
          this.persist({ type: 'forward_open', trade: t });
          this.emit('forwardSignal', s, t);
        }
      }
      // 2. ניהול עסקה פתוחה
      const o = this.open.get(s.id);
      if (o) {
        o.bars++;
        let result: ForwardTrade['result'] = null, exit = F.close[i], gross = 0;
        if (o.tps) {
          // שלושה יעדים: ההתקדמות (יעדים שהושגו, סטופ, רווח ממומש) נשמרת כאירוע כדי לשרוד הפעלה מחדש
          const S: ScaleState = { dir: o.dir, entry: o.entry, tps: o.tps, stop: o.stop ?? o.sl, hits: o.tpHits ?? 0, realized: o.realized ?? 0, done: false, exit: null, closedBy: null, trail: 0, steps: 0 };
          const got = scaleStep(S, F.high[i], F.low[i]);
          if (!S.done && o.bars >= s.def.maxBars) scaleExpire(S, F.close[i]);
          if (S.done) { result = S.closedBy === 'tp' ? 'tp' : S.closedBy === 'sl' ? 'sl' : 'timeout'; exit = S.exit!; gross = S.realized; o.tpHits = S.hits; }
          else if (got) {
            Object.assign(o, { tpHits: S.hits, stop: S.stop, realized: S.realized });
            this.persist({ type: 'forward_tp', strategyId: s.id, tpHits: S.hits, stop: S.stop, realized: S.realized });
            this.emit('forwardTp', s, o);
          }
        } else {
          const hitSl = o.dir === 1 ? F.low[i] <= o.sl : F.high[i] >= o.sl, hitTp = o.dir === 1 ? F.high[i] >= o.tp : F.low[i] <= o.tp;
          result = hitSl ? 'sl' : hitTp ? 'tp' : o.bars >= s.def.maxBars ? 'timeout' : null;
          exit = result === 'sl' ? o.sl : result === 'tp' ? o.tp : F.close[i];
          gross = (exit - o.entry) * o.dir;
        }
        if (result) {
          const pnl = gross - costPerTrade(config.research.costs);
          const { bars, ...rest } = o;
          const t: ForwardTrade = { ...rest, exitTime: F.time[i], exit, result, pnl: r3(pnl), r: r3(pnl / Math.abs(o.entry - o.sl)) };
          this.persist({ type: 'forward_close', trade: t }).then(() => this.checkForward(s));
          this.emit('forwardClose', s, t);
        }
        continue;
      }
      // 3. איתות חדש בנר שנסגר
      const sig = signalAt(F, s.def, i), prev = signalAt(F, s.def, i - 1);
      if (sig !== 0 && sig !== prev && !this.pending.has(s.id) && passFilters(F, s.def, i, sig)) this.pending.set(s.id, { dir: sig, signalTime: F.time[i] });
    }
  }

  forwardStats(id: string) {
    const ts = (this.forward.get(id) || []).filter(t => t.r != null);
    const rs = ts.map(t => t.r!);
    const wins = ts.filter(t => (t.pnl ?? 0) > 0).length;
    return { n: ts.length, wins, winRate: ts.length ? wins / ts.length : null, exp: ts.length ? r3(mean(rs)) : null, netR: r3(rs.reduce((a, b) => a + b, 0)), ci: ts.length >= 10 ? blockBootstrapCI(rs) : null, open: this.open.get(id) ?? null };
  }

  /** ח׳ — אסטרטגיה שעברה גם Forward ממתינה לאישור המשתמש (לא מופעלת אוטומטית) */
  private async checkForward(s: StrategyRecord) {
    if (s.status !== 'forward') return;
    const f = this.forwardStats(s.id), K = config.research.criteria;
    if (f.n >= K.forwardMin && (f.exp ?? 0) > 0) await this.setStatus(s.id, 'awaiting_approval', { key: 'rs.forwardOk', p: { n: f.n, e: f.exp ?? 0 } });
  }

  async setStatus(id: string, status: StrategyStatus, reason: Msg | null = null) {
    await this.persist({ type: 'status', strategyId: id, status, reason, at: Date.now() / 1000 });
    this.emit('changed');
  }

  /** אישור ידני בלבד. מותר רק לאסטרטגיה שעברה את כל הבדיקות וה-Forward */
  async approve(id: string) {
    const s = this.strategies.get(id);
    if (!s) throw new Error('rs.notFound');
    if (s.status !== 'awaiting_approval') throw new Error('rs.notReady');
    for (const o of this.strategies.values()) if (o.status === 'active') await this.setStatus(o.id, 'retired', { key: 'rs.replaced', p: { v: s.version } });
    await this.persist({ type: 'approval', strategyId: id, action: 'approve', at: Date.now() / 1000 });
    await this.setStatus(id, 'active', { key: 'rs.approved' });
  }
  /** חזרה לגרסה קודמת שאושרה בעבר */
  async rollback(id: string) {
    const s = this.strategies.get(id);
    if (!s) throw new Error('rs.notFound');
    if (s.status !== 'retired') throw new Error('rs.notRetired');
    for (const o of this.strategies.values()) if (o.status === 'active') await this.setStatus(o.id, 'retired', { key: 'rs.rolledBack', p: { v: s.version } });
    await this.persist({ type: 'approval', strategyId: id, action: 'rollback', at: Date.now() / 1000 });
    await this.setStatus(id, 'active', { key: 'rs.rollback' });
  }
  async deactivate() {
    for (const o of this.strategies.values()) if (o.status === 'active') {
      await this.persist({ type: 'approval', strategyId: o.id, action: 'deactivate', at: Date.now() / 1000 });
      await this.setStatus(o.id, 'retired', { key: 'rs.deactivated' });
    }
  }
  active() { return [...this.strategies.values()].find(s => s.status === 'active') ?? null; }

  /** עסקאות של אסטרטגיה לתצוגה (מחושב מחדש מאותם נתונים — דטרמיניסטי) */
  tradesOf(id: string): (Trade & { time: number; exitTime: number; seg: number })[] | null {
    const s = this.strategies.get(id); const D = s && this.data[s.def.tf];
    if (!s || !D) return null;
    const [a, b] = D.split, F = D.F;
    return [[F.warm, a], [a, b], [b, F.n]].flatMap(([x, y], seg) => backtest(F, s.def, config.research.costs, x, y).map(t => ({ ...t, time: F.time[t.entryIdx], exitTime: F.time[t.exitIdx], seg })));
  }

  async recordLesson(lesson: Lesson) { await this.persist({ type: 'lesson', lesson }); }
}

const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]));
}
