/* בדיקה היסטורית של Smart Trade Filter: מריצים את המנוע החי עצמו (analyze + makePick) נר אחרי נר על נתוני העבר,
   מעבירים כל איתות דרך הסינון, ומחשבים מה היה קורה (שלושה יעדים + קידום סטופ, אחרי עלויות).
   • בלי מידע עתידי: הניתוח בנר i משתמש רק בנרות 0..i, וטווח הזמן הגבוה רק בנרות שכבר נסגרו.
   • חלוקה לפי זמן: 60% אימון / 20% אימות / 20% בדיקה. ספים ומשקלים נבחרים רק על האימון.
   • בדיקות שאין להן נתונים בעבר (חדשות, מרווח חי, עדכניות) — לא נבדקות כאן (na), רק בזמן אמת. */
import type { Candle, Horizon, TF } from '../../shared/types';
import { analyze } from '../../shared/analysis';
import { makePick } from '../../shared/forecast';
import { config } from '../config';
import { scaleExpire, scalePnl, scaleStart, scaleStep } from '../../shared/scaleout';
import { CHECK_IDS, evaluate, REGIMES_STF, type CheckId, type RegimeWeights, type StfRegime, type StfVersion } from '../../shared/stf';
import { METHODS, methodOf, type Method } from '../../shared/report';

const yieldLoop = () => new Promise(r => setImmediate(r));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const ST: Record<string, string> = { pass: 'p', wait: 'w', fail: 'f', na: 'n' };

interface Row {
  i: number; t: number; dir: 1 | -1; legacy: boolean; regime: StfRegime;
  st: string; // סטטוס לכל בדיקה, לפי CHECK_IDS
  base: number; // ציון בלי רכיב האישורים (לחישוב מחדש עם משקלים)
  absScore: number; votes: [Method, number, number][]; // [שיטה, משקל, 1=בעד]
  netR: number; exitIdx: number;
}
export interface SegM { n: number; win: number | null; avgR: number | null; sumR: number; pf: number | null }
export interface StfStudy {
  at: number; version: string; trail: number; cost: number;
  tfs: { tf: string; horizon: Horizon; bars: number; candidates: number; from: number; to: number; split: [number, number] }[];
  compare: { policy: string; seg: Record<'train' | 'val' | 'test', SegM> }[];
  ablation: { id: CheckId; seg: Record<'train' | 'val' | 'test', { dn: number; dR: number }>; verdict: 'helps' | 'hurts' | 'mixed' | 'inactive'; rejectShare: number }[];
  regimes: { regime: StfRegime; seg: Record<'train' | 'val' | 'test', SegM> }[];
  methodLift: { regime: StfRegime; method: Method; train: number | null; val: number | null; nT: number; nV: number; validated: boolean }[];
  grid: { thr: number; seg: Record<'train' | 'val' | 'test', SegM> }[];
  proposal: { threshold: number; weights: RegimeWeights; seg: Record<'train' | 'val' | 'test', SegM>; vsActive: Record<'train' | 'val' | 'test', number>; ok: boolean; reason: string } | null;
}

const SPECS: { horizon: Horizon; tf: TF; htfTf: TF; sec: number; htfSec: number }[] = [
  { horizon: '5m', tf: '5m', htfTf: '15m', sec: 300, htfSec: 900 },
  { horizon: '15m', tf: '15m', htfTf: '1h', sec: 900, htfSec: 3600 },
  { horizon: '1h', tf: '1h', htfTf: '4h', sec: 3600, htfSec: 14400 },
];
const WIN = 1000, MAX_HOLD = 400;

function confirmOf(r: Row, w: RegimeWeights) {
  let ws = 0, ag = 0;
  for (const [m, k0, a] of r.votes) { const k = k0 * (w[r.regime]?.[m] ?? 1); ws += k; if (a) ag += k; }
  return ws > 0 ? 0.5 * (ag / ws) + 0.5 * Math.min(1, r.absScore / 0.6) : 0;
}
const scoreOf = (r: Row, w: RegimeWeights) => Math.round(100 * (r.base + 0.30 * confirmOf(r, w)));
const CI = Object.fromEntries(CHECK_IDS.map((c, i) => [c, i])) as Record<CheckId, number>;
function pass(r: Row, thr: number, w: RegimeWeights, skip?: CheckId) {
  for (let k = 0; k < r.st.length; k++) { if (CHECK_IDS[k] === 'score' || CHECK_IDS[k] === skip) continue; const s = r.st[k]; if (s === 'f' || s === 'w') return false; }
  return scoreOf(r, w) >= thr;
}

/** מסלול שלא חופף: בכל טווח עסקה אחת בכל פעם (כמו בזמן אמת) */
function sim(rows: Row[], pred: (r: Row) => boolean): number[] {
  let busy = -1; const out: number[] = [];
  for (const r of rows) { if (r.i <= busy || !pred(r)) continue; out.push(r.netR); busy = r.exitIdx; }
  return out;
}
function m(rs: number[]): SegM {
  if (!rs.length) return { n: 0, win: null, avgR: null, sumR: 0, pf: null };
  const w = rs.filter(x => x > 0), gw = w.reduce((s, x) => s + x, 0), gl = -rs.filter(x => x <= 0).reduce((s, x) => s + x, 0), sum = rs.reduce((s, x) => s + x, 0);
  return { n: rs.length, win: r3(w.length / rs.length), avgR: r3(sum / rs.length), sumR: r3(sum), pf: gl > 0 ? r3(gw / gl) : null };
}

async function replay(spec: typeof SPECS[number], candles: Candle[], V: StfVersion, cost: number, trail: number) {
  const rows: Row[] = [];
  const htf: Candle[] = [];
  let curB: Candle | null = null, H: ReturnType<typeof analyze> = null, hLen = -1;
  for (let i = 0; i < candles.length; i++) {
    const k = candles[i], closeT = k.time + spec.sec;
    // טווח גבוה: נר נכנס לרשימה רק כשהוא נסגר
    const b = Math.floor(k.time / spec.htfSec) * spec.htfSec;
    if (!curB || curB.time !== b) { if (curB) htf.push({ ...curB, complete: true }); curB = { ...k, time: b }; }
    else { curB.high = Math.max(curB.high, k.high); curB.low = Math.min(curB.low, k.low); curB.close = k.close; }
    if (curB && closeT >= curB.time + spec.htfSec) { htf.push({ ...curB, complete: true }); curB = null; }
    if (i < 300) continue;
    if (htf.length !== hLen) { H = analyze(htf.slice(-WIN), spec.htfTf); hLen = htf.length; }
    if (!H) continue;
    const win = candles.slice(Math.max(0, i - WIN + 1), i + 1);
    const A = analyze(win, spec.tf);
    if (!A) continue;
    const p = makePick(spec.horizon, A, H, closeT);
    if (!p || p.f.direction === 'WAIT' || p.f.sl == null || !p.f.tps) continue;
    const f = p.f, dir = f.direction === 'LONG' ? 1 : -1;
    const res = evaluate({ source: 'engine', horizon: spec.horizon, tf: spec.tf, htf: H.tf, dir, price: f.price, time: f.time, entry: f.entry!, sl: f.sl!, tps: f.tps!, rr: f.rr ?? 0, score: f.score, quality: f.quality, factors: f.factors, legacyFails: f.waitReasons }, { now: closeT, A, H, candles: win, barComplete: true, mode: 'hist', cost }, V);
    // תוצאה: מהנר הבא, סטופ קודם בכל נר
    const S = scaleStart(dir, f.price, f.sl!, f.tps!, trail, false, config.beAt);
    let j = i + 1;
    for (; j < candles.length && j <= i + MAX_HOLD; j++) { scaleStep(S, candles[j].high, candles[j].low); if (S.done) break; }
    if (!S.done) { j = Math.min(j, candles.length - 1); scaleExpire(S, candles[j].close); }
    const risk = Math.abs(f.price - f.sl!) || 1e-9;
    const c = res.components;
    rows.push({
      i, t: closeT, dir, legacy: res.legacy, regime: res.regime.regime,
      st: CHECK_IDS.map(id => ST[res.checks.find(x => x.id === id)?.status ?? 'na']).join(''),
      base: 0.20 * c.regime + 0.15 * c.history + 0.15 * c.timing + 0.10 * c.rr + 0.10 * c.cost,
      absScore: Math.abs(f.score),
      votes: f.factors.filter(x => Math.abs(x.score) >= 0.2).map(x => [methodOf(x.key) ?? 'structure', x.weight, Math.sign(x.score) === dir ? 1 : 0] as [Method, number, number]),
      netR: r3((scalePnl(S) - cost) / risk), exitIdx: j,
    });
    if (i % 2000 === 0) await yieldLoop();
  }
  return rows;
}

export async function runStfStudy(data: Partial<Record<string, Candle[]>>, active: StfVersion, cost: number, trail: number, onProgress?: (d: number, t: number) => void): Promise<StfStudy> {
  const all: { spec: typeof SPECS[number]; rows: Row[]; a: number; b: number; bars: number; from: number; to: number }[] = [];
  for (const [si, spec] of SPECS.entries()) {
    const cs = data[spec.tf];
    if (!cs || cs.length < 2000) continue;
    onProgress?.(si, SPECS.length);
    const rows = await replay(spec, cs, active, cost, trail);
    if (!rows.length) continue;
    const t0 = rows[0].i, t1 = rows[rows.length - 1].i, span = t1 - t0;
    all.push({ spec, rows, a: t0 + Math.floor(span * 0.6), b: t0 + Math.floor(span * 0.8), bars: cs.length, from: cs[0].time, to: cs[cs.length - 1].time });
  }
  const SEGS = ['train', 'val', 'test'] as const;
  const segRows = (x: typeof all[number], s: typeof SEGS[number]) => x.rows.filter(r => s === 'train' ? r.i < x.a : s === 'val' ? r.i >= x.a && r.i < x.b : r.i >= x.b);
  /** מדיניות על כל הטווחים יחד (כל טווח — מסלול נפרד) */
  const pol = (pred: (r: Row) => boolean) => Object.fromEntries(SEGS.map(s => [s, m(all.flatMap(x => sim(segRows(x, s), pred)))])) as Record<typeof SEGS[number], SegM>;
  const thr0 = active.params.threshold, w0 = active.weights;

  const compare = [
    { policy: 'all', seg: pol(() => true) },
    { policy: 'legacy', seg: pol(r => r.legacy) },
    { policy: 'active', seg: pol(r => pass(r, thr0, w0)) },
  ];
  const activeSeg = compare[2].seg;

  // תרומה של כל מסנן: הפעלה בלעדיו מול הפעלה מלאה. dR חיובי = בלעדיו טוב יותר (המסנן מזיק)
  const ablation: StfStudy['ablation'] = [];
  const candAll = all.flatMap(x => x.rows);
  for (const id of CHECK_IDS) {
    if (id === 'score') continue;
    const k = CI[id];
    const active_ = candAll.filter(r => r.st[k] === 'f' || r.st[k] === 'w').length;
    if (!active_) { ablation.push({ id, seg: { train: { dn: 0, dR: 0 }, val: { dn: 0, dR: 0 }, test: { dn: 0, dR: 0 } }, verdict: 'inactive', rejectShare: 0 }); continue; }
    const s = pol(r => pass(r, thr0, w0, id));
    const seg = Object.fromEntries(SEGS.map(g => [g, { dn: s[g].n - activeSeg[g].n, dR: r3(s[g].sumR - activeSeg[g].sumR) }])) as StfStudy['ablation'][number]['seg'];
    const signs = SEGS.map(g => Math.sign(seg[g].dR));
    const verdict = signs.every(x => x < 0) ? 'helps' : signs.every(x => x > 0) ? 'hurts' : 'mixed';
    ablation.push({ id, seg, verdict, rejectShare: r3(active_ / candAll.length) });
  }

  // ביצועים לפי מצב שוק — עסקאות המנוע הישן (כל טווח — מסלול לא חופף)
  const regimes = REGIMES_STF.map(rg => ({ regime: rg, seg: Object.fromEntries(SEGS.map(s => [s, m(all.flatMap(x => sim(segRows(x, s), r => r.legacy && r.regime === rg)))])) as Record<typeof SEGS[number], SegM> }));

  // אילו שיטות עובדות באיזה מצב שוק: R נטו כשהשיטה בעד מול כשהיא נגד (כל המועמדים, חופפים — אינדיקציה)
  const lift = (rows: Row[], rg: StfRegime, mt: Method) => {
    let a = 0, na = 0, o = 0, no = 0;
    for (const r of rows) { if (r.regime !== rg) continue; const v = r.votes.find(x => x[0] === mt); if (!v) continue; if (v[2]) { a += r.netR; na++; } else { o += r.netR; no++; } }
    return { lift: na >= 30 && no >= 30 ? r3(a / na - o / no) : null, n: Math.min(na, no) };
  };
  const methodLift: StfStudy['methodLift'] = [];
  const weights: RegimeWeights = {};
  for (const rg of REGIMES_STF) for (const mt of METHODS) {
    const T = lift(all.flatMap(x => segRows(x, 'train')), rg, mt), Vv = lift(all.flatMap(x => segRows(x, 'val')), rg, mt);
    const validated = T.lift != null && Vv.lift != null && Math.sign(T.lift) === Math.sign(Vv.lift) && Math.abs(T.lift) >= 0.05;
    methodLift.push({ regime: rg, method: mt, train: T.lift, val: Vv.lift, nT: T.n, nV: Vv.n, validated });
    if (validated) (weights[rg] ??= {})[mt] = r3(1 + Math.max(-0.5, Math.min(0.5, T.lift!)));
  }

  // סף: נבחר רק על האימון (סה"כ R נטו, לפחות 30 עסקאות), עם המשקלים המוצעים
  const GRID = [0, 40, 45, 50, 55, 60, 65, 70, 75, 80];
  const grid = GRID.map(thr => ({ thr, seg: pol(r => pass(r, thr, weights)) }));
  const okGrid = grid.filter(g => g.seg.train.n >= 30);
  const best = okGrid.sort((x, y) => y.seg.train.sumR - x.seg.train.sumR)[0];
  grid.sort((x, y) => x.thr - y.thr);
  let proposal: StfStudy['proposal'] = null;
  if (best) {
    const vs = Object.fromEntries(SEGS.map(s => [s, r3(best.seg[s].sumR - activeSeg[s].sumR)])) as Record<typeof SEGS[number], number>;
    const same = best.thr === thr0 && JSON.stringify(weights) === JSON.stringify(w0);
    const ok = !same && vs.val > 0 && vs.test >= 0 && (best.seg.val.avgR ?? -1) > 0 && best.seg.val.n >= 20 && best.seg.test.n >= 20;
    proposal = { threshold: best.thr, weights, seg: best.seg, vsActive: vs, ok, reason: same ? 'same' : ok ? 'ok' : vs.val <= 0 ? 'valWorse' : vs.test < 0 ? 'testWorse' : 'valNeg' };
  }
  return {
    at: Date.now() / 1000, version: active.id, trail, cost,
    tfs: all.map(x => ({ tf: x.spec.tf, horizon: x.spec.horizon, bars: x.bars, candidates: x.rows.length, from: x.from, to: x.to, split: [x.rows.find(r => r.i >= x.a)?.t ?? 0, x.rows.find(r => r.i >= x.b)?.t ?? 0] as [number, number] })),
    compare, ablation, regimes, methodLift, grid, proposal,
  };
}
