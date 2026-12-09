/* Smart Trade Filter — שכבת הבקרה שכל איתות עובר לפני כניסה לעסקה.
   לוגיקה טהורה (בלי שרת): אותו קוד רץ בזמן אמת ובבדיקה ההיסטורית, כך שמה שנמדד בעבר הוא מה שרץ בפועל.
   • כל בדיקה מחזירה pass / wait / fail / na. fail → REJECTED, wait → WAITING, אחרת לפי ציון האיכות.
   • כל הספים נקבעו מראש (גרסה stf-1). שינוי ספים או משקלים = גרסה חדשה, רק אחרי בדיקה היסטורית, מחוץ למדגם, בדמו ובאישור.
   • הסינון רק מצמצם: הוא לא משנה גודל עסקה ולא עוקף מגבלות סיכון. */
import type { Analysis, Candle, Factor, Horizon, Msg } from './types';
import { methodOf, type Method } from './report';

export type StfDecision = 'APPROVED' | 'WAITING' | 'REJECTED' | 'EXPIRED';
export const REGIMES_STF = ['up', 'down', 'range', 'highVol', 'lowVol', 'reversal', 'unclear'] as const;
export type StfRegime = typeof REGIMES_STF[number];
export const CHECK_IDS = ['halt', 'data', 'spread', 'candle', 'news', 'late', 'counter', 'range', 'fakeout', 'conflict', 'room', 'volatility', 'rr', 'cost', 'score'] as const;
export type CheckId = typeof CHECK_IDS[number];
export type CheckStatus = 'pass' | 'wait' | 'fail' | 'na';
export interface Check { id: CheckId; status: CheckStatus; p?: Record<string, string | number> }

export interface StfParams {
  /** סף ציון לאישור */
  threshold: number;
  /** כניסה מאוחרת: תנועה של יותר מ-lateAtr ATR ב-lateBars נרות, או מרחק של extEma ATR מ-EMA20 */
  lateAtr: number; lateBars: number; extEma: number; rsiHi: number; rsiLo: number;
  /** תנודתיות: יחס הטווח של 4 נרות לממוצע 96 הקודמים */
  volHigh: number; volDead: number;
  /** כיוון חלש / סתירות: |ציון| מינימלי, איכות מינימלית */
  minScore: number; minQuality: number;
  /** יחס סיכוי/סיכון נטו (אחרי עלויות) עד TP2, ועלות מקסימלית בשברי R */
  minRR: number; maxCostR: number;
  /** חדשות: דקות לפני/אחרי פרסום משמעותי */
  newsMin: number;
  /** כמה נרות ממתינים לאישור חסר לפני שההזדמנות פגה */
  maxWaitBars: number;
  /** מרווח מקסימלי ($) ונתונים ישנים (שניות) */
  spreadMax: number; staleSec: number;
}
/** משקל לכל שיטה בכל מצב שוק (1 = רגיל). נקבע רק מבדיקה היסטורית שאומתה מחוץ למדגם */
export type RegimeWeights = Partial<Record<StfRegime, Partial<Record<Method, number>>>>;
export interface StfVersion { id: string; createdAt: number; params: StfParams; weights: RegimeWeights; note: Msg; parent: string | null }

export const STF_BASE: StfParams = {
  threshold: 55, lateAtr: 2.5, lateBars: 6, extEma: 2, rsiHi: 75, rsiLo: 25,
  volHigh: 2, volDead: 0.4, minScore: 0.3, minQuality: 60, minRR: 1.5, maxCostR: 0.15,
  newsMin: 30, maxWaitBars: 6, spreadMax: 0.6, staleSec: 300,
};
export const STF_V1: StfVersion = { id: 'stf-1', createdAt: 0, params: STF_BASE, weights: {}, note: { key: 'sv.v1' }, parent: null };

export interface Candidate {
  source: 'engine' | 'pick' | 'strategy';
  horizon: Horizon; tf: string; htf: string;
  dir: 1 | -1; price: number; time: number;
  entry: [number, number]; sl: number; tps: [number, number, number]; rr: number;
  /** ציון המנוע (עם סימן) ואיכות ההתאמה בין האינדיקטורים */
  score: number; quality: number; factors: Factor[];
  /** המסננים של המנוע הישן (v1) שלא עברו — לשם השוואה "לפני / אחרי" */
  legacyFails: Msg[];
  /** אסטרטגיה מהמחקר: מזהה */ strategyId?: string;
}

export interface NewsEvent { time: number; title: string; impact: 'high' | 'medium' | 'low'; currency: string }
export interface StfCtx {
  now: number;
  A: Analysis; H: Analysis | null;
  /** נרות סגורים של טווח הזמן הראשי (לפחות ~120) */
  candles: Candle[];
  /** האם האיתות מבוסס על נר סגור */
  barComplete: boolean;
  /** live = בזמן אמת; hist = בדיקה היסטורית (בדיקות שאין להן נתונים בעבר — na) */
  mode: 'live' | 'hist';
  data?: { connected: boolean; marketOpen: boolean; ageSec: number | null; spread: number | null };
  news?: { ok: boolean; events: NewsEvent[] };
  /** עלות לעסקה בדולרים לאונקייה (מרווח + החלקה + עמלה) */
  cost: number;
  halt?: { active: boolean; reason: string | null };
  /** ביצועים בזמן אמת לפי טווח ומצב שוק: R נטו ממוצע ומספר עסקאות */
  live?: { n: number; avgR: number } | null;
}

export interface RegimeInfo { regime: StfRegime; volRatio: number | null; atrPct: number | null; er: number | null; move: number | null }
export interface StfResult {
  version: string; decision: StfDecision; score: number; regime: RegimeInfo;
  checks: Check[]; components: Record<string, number>;
  /** רשימת הבדיקות שנכשלו / ממתינות */ fails: CheckId[]; waits: CheckId[];
  /** האם המנוע הישן היה נכנס (לשם השוואה) */ legacy: boolean;
  netRR: number; costR: number;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const tr = (c: Candle[], i: number) => i > 0 ? Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close)) : c[i].high - c[i].low;

/** מצב השוק בזמן אמת. סדר עדיפות קבוע: שינוי מגמה → תנודתיות גבוהה → מגמה → דשדוש → תנודתיות נמוכה → לא ברור */
export function classifyRegime(A: Analysis, candles: Candle[]): RegimeInfo {
  const n = candles.length - 1;
  let volRatio: number | null = null, atrPct: number | null = null, er: number | null = null, move: number | null = null;
  if (n >= 100) {
    let a = 0, b = 0;
    for (let i = n - 3; i <= n; i++) a += tr(candles, i);
    for (let i = n - 99; i <= n - 4; i++) b += tr(candles, i);
    volRatio = b > 0 ? (a / 4) / (b / 96) : null;
  }
  if (n >= 220) {
    // ATR14 פשוט לאורך 200 נרות, ואחוזון של הערך הנוכחי
    const atrs: number[] = [];
    for (let j = n - 199; j <= n; j++) { let s = 0; for (let i = j - 13; i <= j; i++) s += tr(candles, i); atrs.push(s / 14); }
    const cur = atrs[atrs.length - 1];
    atrPct = atrs.filter(v => v <= cur).length / atrs.length;
  }
  if (n >= 21) {
    let path = 0;
    for (let i = n - 19; i <= n; i++) path += Math.abs(candles[i].close - candles[i - 1].close);
    er = path > 0 ? Math.abs(candles[n].close - candles[n - 20].close) / path : 0;
  }
  if (n >= 7 && A.atr > 0) move = (candles[n].close - candles[n - 6].close) / A.atr;
  const nIdx = A.series.times.length - 1;
  const last = A.structure[A.structure.length - 1];
  let regime: StfRegime = 'unclear';
  if (last && last.type === 'CHoCH' && nIdx - last.idx <= 5) regime = 'reversal';
  else if (volRatio != null && volRatio >= 2) regime = 'highVol';
  else if (A.state === 'bullish' && (er ?? 0) >= 0.25) regime = 'up';
  else if (A.state === 'bearish' && (er ?? 0) >= 0.25) regime = 'down';
  else if (A.state === 'range' || (er ?? 1) < 0.15) regime = 'range';
  else if (atrPct != null && atrPct <= 0.15) regime = 'lowVol';
  return { regime, volRatio: volRatio == null ? null : r2(volRatio), atrPct: atrPct == null ? null : r2(atrPct), er: er == null ? null : r2(er), move: move == null ? null : r2(move) };
}

/** CHoCH בכיוון העסקה ב-10 הנרות האחרונים — אישור לכניסה נגד טווח הזמן הגבוה */
function recentChoch(A: Analysis, dir: 1 | -1, bars = 10) {
  const n = A.series.times.length - 1;
  return A.structure.some(e => e.type === 'CHoCH' && e.dir === dir && n - e.idx <= bars);
}

/** משקל שיטה לפי מצב שוק (רק משקלים שאומתו; אחרת 1) */
const weightOf = (w: RegimeWeights, regime: StfRegime, f: Factor) => { const m = methodOf(f.key); return (m && w[regime]?.[m]) ?? 1; };

export function evaluate(c: Candidate, ctx: StfCtx, V: StfVersion = STF_V1): StfResult {
  const P = V.params, A = ctx.A, dir = c.dir;
  const checks: Check[] = [];
  const add = (id: CheckId, status: CheckStatus, p?: Check['p']) => checks.push({ id, status, ...(p ? { p } : {}) });
  const reg = classifyRegime(A, ctx.candles);
  const legacyKeys = new Set(c.legacyFails.map(m => m.key));
  const mid = (c.entry[0] + c.entry[1]) / 2;
  const risk = Math.abs(mid - c.sl) || 1e-9;
  const costR = ctx.cost / risk;
  const netRR = (Math.abs(c.tps[1] - mid) - ctx.cost) / (risk + ctx.cost);

  // 0. עצירת מסחר (מגבלות הפסד / הידרדרות / תקלה)
  add('halt', ctx.halt?.active ? 'fail' : ctx.mode === 'hist' ? 'na' : 'pass', ctx.halt?.reason ? { r: ctx.halt.reason } : undefined);
  // 1. נתונים: חיבור, שוק פתוח, עדכניות
  if (ctx.mode === 'hist' || !ctx.data) add('data', 'na');
  else {
    const d = ctx.data, stale = d.ageSec != null && d.ageSec > P.staleSec;
    add('data', !d.connected || !d.marketOpen || stale ? 'fail' : 'pass', d.ageSec != null ? { s: Math.round(d.ageSec) } : undefined);
  }
  // 2. מרווח
  if (ctx.mode === 'hist' || ctx.data?.spread == null) add('spread', 'na');
  else add('spread', ctx.data.spread > P.spreadMax ? 'wait' : 'pass', { v: r2(ctx.data.spread), max: P.spreadMax });
  // 3. נר סגור
  add('candle', ctx.barComplete ? 'pass' : 'wait');
  // 4. חדשות
  if (ctx.mode === 'hist' || !ctx.news) add('news', 'na');
  else if (!ctx.news.ok) add('news', 'na', { u: 1 });
  else {
    const near = ctx.news.events.filter(e => e.impact === 'high' && Math.abs(e.time - ctx.now) <= P.newsMin * 60);
    add('news', near.length ? 'wait' : 'pass', near.length ? { t: near[0].title.slice(0, 60), m: Math.round((near[0].time - ctx.now) / 60) } : undefined);
  }
  // 5. כניסה מאוחרת: תנועה חדה שכבר קרתה / מתיחה מ-EMA20 / RSI בקיצון → ממתינים לתיקון
  const mv = (reg.move ?? 0) * dir, ext = A.atr > 0 ? ((A.price - A.ema.e20) * dir) / A.atr : 0;
  const rsiX = (dir === 1 && A.rsi > P.rsiHi) || (dir === -1 && A.rsi < P.rsiLo);
  add('late', mv >= P.lateAtr || ext >= P.extEma || rsiX ? 'wait' : 'pass', { mv: r2(mv), ext: r2(ext), rsi: r2(A.rsi) });
  // 6. נגד המגמה: מותר רק עם CHoCH בכיוון העסקה
  const H = ctx.H, htfDir = H ? (H.state === 'bullish' ? 1 : H.state === 'bearish' ? -1 : 0) : 0;
  if (htfDir && htfDir !== dir) add('counter', recentChoch(A, dir) ? 'pass' : 'fail', { tf: c.htf, ok: recentChoch(A, dir) ? 1 : 0 });
  else add('counter', 'pass');
  // 7. דשדוש — המנוע עוקב מגמה, ולא מתאים לדשדוש
  add('range', reg.regime === 'range' ? 'fail' : 'pass', reg.er != null ? { er: reg.er } : undefined);
  // 8. פריצת שווא: פריצה חלשה בכיוון → ממתינים לאישור; פריצת שווא נגד הכיוון → נפסל
  const nIdx = A.series.times.length - 1;
  const bo = A.breakouts.filter(b => b.idx >= nIdx - 2).pop();
  if (bo && bo.kind === 'false') add('fakeout', bo.dir === dir ? 'wait' : 'fail', { lvl: r2(bo.level) });
  else add('fakeout', 'pass');
  // 9. סתירות בין השיטות: כיוון חלש / התאמה נמוכה / המבנה נגד
  const struct = c.factors.find(f => f.key === 'f.structure');
  const conflict = legacyKeys.has('w.weak') || legacyKeys.has('w.mixed') || (struct != null && struct.score * dir <= -0.5);
  add('conflict', conflict ? 'fail' : 'pass', { s: r2(Math.abs(c.score)), q: c.quality });
  // 10. מקום ליעד: מכשול קרוב מ-1.3R
  const room = c.legacyFails.find(m => m.key === 'w.noRoom');
  add('room', room ? 'fail' : 'pass', room?.p);
  // 11. תנודתיות חריגה (ממתינים שתירגע) / שוק מת
  if (reg.volRatio == null) add('volatility', 'na');
  else add('volatility', reg.volRatio >= P.volHigh ? 'wait' : reg.volRatio <= P.volDead ? 'fail' : 'pass', { v: reg.volRatio });
  // 12. יחס סיכוי/סיכון נטו ועלויות
  add('rr', netRR < P.minRR ? 'fail' : 'pass', { v: r2(netRR), min: P.minRR });
  add('cost', costR > P.maxCostR ? 'fail' : 'pass', { v: r2(costR), max: P.maxCostR });

  // ── ציון איכות 0–100 ──
  const w = V.weights;
  let ws = 0, agree = 0;
  for (const f of c.factors) {
    if (Math.abs(f.score) < 0.2) continue;
    const k = f.weight * weightOf(w, reg.regime, f);
    ws += k; if (Math.sign(f.score) === dir) agree += k;
  }
  const confirm = ws > 0 ? 0.5 * (agree / ws) + 0.5 * clamp(Math.abs(c.score) / 0.6) : 0;
  const fitBase: Record<StfRegime, number> = { up: dir === 1 ? 1 : 0.1, down: dir === -1 ? 1 : 0.1, reversal: recentChoch(A, dir, 5) ? 0.7 : 0.2, range: 0.2, highVol: 0.3, lowVol: 0.5, unclear: 0.4 };
  const regimeFit = fitBase[reg.regime];
  const history = ctx.live && ctx.live.n >= 20 ? clamp(0.5 + ctx.live.avgR) : 0.5;
  const timing = clamp(1 - 0.7 * clamp(Math.max(0, mv) / P.lateAtr) - 0.3 * clamp(Math.max(0, ext) / P.extEma));
  const rrC = clamp((netRR - 1) / 2);
  const costC = 1 - clamp(costR / P.maxCostR);
  const components = { confirm: r2(confirm), regime: r2(regimeFit), history: r2(history), timing: r2(timing), rr: r2(rrC), cost: r2(costC) };
  const score = Math.round(100 * (0.30 * confirm + 0.20 * regimeFit + 0.15 * history + 0.15 * timing + 0.10 * rrC + 0.10 * costC));

  const fails = checks.filter(x => x.status === 'fail').map(x => x.id);
  const waits = checks.filter(x => x.status === 'wait').map(x => x.id);
  let decision: StfDecision;
  if (fails.length) decision = 'REJECTED';
  else if (waits.length) decision = 'WAITING';
  else if (score < P.threshold) { decision = 'REJECTED'; fails.push('score'); add('score', 'fail', { v: score, min: P.threshold }); }
  else { decision = 'APPROVED'; add('score', 'pass', { v: score, min: P.threshold }); }
  return { version: V.id, decision, score, regime: reg, checks, components, fails, waits, legacy: c.legacyFails.length === 0, netRR: r2(netRR), costR: r2(costR) };
}

/** האם תוצאה עוברת "מדיניות" נתונה — לבדיקה היסטורית: סף אחר, או בלי בדיקה מסוימת (ablation) */
export function passes(r: Pick<StfResult, 'checks' | 'score'>, threshold: number, skip?: CheckId) {
  for (const x of r.checks) { if (x.id === 'score' || x.id === skip) continue; if (x.status === 'fail' || x.status === 'wait') return false; }
  return r.score >= threshold;
}
