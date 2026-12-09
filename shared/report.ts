/* סיכום ביצועי האיתותים: מה המערכת זיהתה, ואיך כל איתות הסתיים בפועל.
   איתות "עצמאי": בכל טווח זמן נספר איתות חדש רק אחרי שהקודם הסתיים — כדי שעדכון רמות של אותו מהלך לא ייספר כמה עסקאות. */
import type { Factor, ForecastOutcome, Horizon, Msg, StoredForecast } from './types';
import { HORIZONS } from './types';

export interface Signal {
  id: string; horizon: Horizon; direction: 'LONG' | 'SHORT'; createdAt: number; price: number;
  sl: number; tp: number; tps?: [number, number, number] | null; rr: number | null; quality: number; factors: Factor[];
  outcome: ForecastOutcome | null;
  /** עסקת היום (מאולצת) — נמדדת בנפרד; waitReasons = המסננים שלא עברה */
  pick?: boolean; waitReasons?: Msg[];
  /** אחרי איזה יעד הסטופ עובר לכניסה (חסר = 1) */
  beAt?: number;
}

export const METHODS = ['structure', 'ema', 'htf', 'rsi', 'macd', 'location', 'pattern', 'breakout'] as const;
export type Method = typeof METHODS[number];
export function methodOf(key: string): Method | null {
  const k = key.replace(/^f\./, '');
  if (k === 'structure' || k === 'ema' || k === 'htf' || k === 'macd') return k;
  if (k.startsWith('rsi')) return 'rsi';
  if (k.startsWith('loc')) return 'location';
  if (k === 'pattern' || k === 'noPattern') return 'pattern';
  if (k === 'breakout' || k === 'falseBreak' || k === 'noBreak') return 'breakout';
  return null;
}

/** איתותים עצמאיים, לפי סדר כרונולוגי */
export function independentSignals(history: StoredForecast[], outcomes: (id: string) => ForecastOutcome | undefined): Signal[] {
  const busyUntil: Record<string, number> = {};
  const out: Signal[] = [];
  for (const f of [...history].sort((a, b) => a.createdAt - b.createdAt)) {
    if (f.direction === 'WAIT' || f.sl == null || f.tp == null) continue;
    const o = outcomes(f.id) ?? null;
    if (o?.result === 'void') continue; // מקור המחיר התחלף — לא נמדד
    const lane = f.pick ? 'pick:' + f.id : f.horizon; // עסקת היום — תמיד נספרת (לכל היותר כמה ביום), ולא חוסמת איתותים רגילים
    if (f.createdAt < (busyUntil[lane] ?? 0)) continue; // האיתות הקודם במסלול הזה עוד פתוח
    busyUntil[lane] = o ? o.exitTime : Infinity;
    out.push({ id: f.id, horizon: f.horizon, direction: f.direction, createdAt: f.createdAt, price: f.price, sl: f.sl, tp: f.tp, ...(f.tps ? { tps: f.tps } : {}), rr: f.rr, quality: f.quality, factors: f.factors, outcome: o, ...(f.beAt ? { beAt: f.beAt } : {}), ...(f.pick ? { pick: true, waitReasons: f.waitReasons } : {}) });
  }
  return out;
}

/** רווח/הפסד בדולרים לאונקייה (תנועת מחיר), בלי מרווח ועמלות */
/** רווח בדולרים לאונקייה. בעסקה עם שלושה יעדים — הרווח המשוקלל של כל החלקים (pnlR × סיכון) */
export const pnlPoints = (s: Signal) => !s.outcome ? null : s.outcome.tpHits != null ? s.outcome.pnlR * Math.abs(s.price - s.sl) : (s.outcome.exitPrice - s.price) * (s.direction === 'LONG' ? 1 : -1);

/** כל עסקה היא רווח או הפסד. עסקאות ישנות שנסגרו בזמן (לפני שבוטלה הפקיעה) — לפי הסימן של התוצאה, בלי לשנות את הנתונים שנשמרו */
export const isWin = (o: ForecastOutcome) => o.result === 'tp' || (o.result === 'expired' && o.pnlR > 0);

/** פילוח לפי יעדים — רק לעסקאות עם שלושה יעדים: סטופ לפני TP1 / סטופ מקודם ברווח לפני TP1 / TP1 בלבד / TP2 / TP3 */
export interface Ladder { n: number; sl: number; trail: number; tp1: number; tp2: number; tp3: number; r: number }
export function ladderOf(os: (ForecastOutcome | null | undefined)[]): Ladder {
  const L: Ladder = { n: 0, sl: 0, trail: 0, tp1: 0, tp2: 0, tp3: 0, r: 0 };
  for (const o of os) {
    if (!o || o.tpHits == null || o.result === 'void') continue;
    L.n++; L.r += o.pnlR;
    if (o.tpHits === 0) { if (o.pnlR > 0) L.trail++; else L.sl++; } else if (o.tpHits === 1) L.tp1++; else if (o.tpHits === 2) L.tp2++; else L.tp3++;
  }
  L.r = round(L.r);
  return L;
}

interface Agg { n: number; wins: number; losses: number; r: number; pts: number }
const agg = (xs: Signal[]): Agg & { winRate: number | null; ladder: Ladder } => {
  const done = xs.filter(s => s.outcome);
  const a: Agg = { n: xs.length, wins: 0, losses: 0, r: 0, pts: 0 };
  for (const s of done) {
    const o = s.outcome!;
    if (isWin(o)) a.wins++; else a.losses++;
    a.r += o.pnlR; a.pts += pnlPoints(s)!;
  }
  // אחוז הצלחה = רווחים מתוך כל העסקאות שנסגרו
  return { ...a, r: round(a.r), pts: round(a.pts), winRate: a.wins + a.losses ? a.wins / (a.wins + a.losses) : null, ladder: ladderOf(done.map(s => s.outcome)) };
};
const round = (v: number) => Math.round(v * 100) / 100;

export function report(all: Signal[], from: number, to: number) {
  const xs = all.filter(s => s.createdAt >= from && s.createdAt < to);
  const done = xs.filter(s => s.outcome);
  // עקומת R מצטברת לפי זמן הסגירה
  let cum = 0;
  const curve = [...done].sort((a, b) => a.outcome!.exitTime - b.outcome!.exitTime).map(s => ({ t: s.outcome!.exitTime, r: round(cum += s.outcome!.pnlR) }));
  let peak = 0, maxDD = 0;
  for (const p of curve) { peak = Math.max(peak, p.r); maxDD = Math.max(maxDD, peak - p.r); }
  let streak = 0, maxLossStreak = 0;
  for (const s of [...done].sort((a, b) => a.outcome!.exitTime - b.outcome!.exitTime)) { streak = s.outcome!.pnlR < 0 ? streak + 1 : 0; maxLossStreak = Math.max(maxLossStreak, streak); }
  const by = <K extends string>(keys: readonly K[], f: (s: Signal) => K) => keys.map(k => ({ key: k, ...agg(xs.filter(s => f(s) === k)) }));
  // לכל שיטה: איך הסתיימו איתותים שהשיטה תמכה בהם, לעומת איתותים שהיא התנגדה להם
  const methods = METHODS.map(m => {
    const stance = (s: Signal) => { const f = s.factors.find(x => methodOf(x.key) === m); const v = f ? f.score * (s.direction === 'LONG' ? 1 : -1) : 0; return v >= 0.2 ? 1 : v <= -0.2 ? -1 : 0; };
    return { key: m, support: agg(done.filter(s => stance(s) === 1)), against: agg(done.filter(s => stance(s) === -1)) };
  });
  const sorted = [...done].sort((a, b) => b.outcome!.pnlR - a.outcome!.pnlR);
  return {
    from, to,
    total: agg(xs), open: xs.length - done.length,
    byHorizon: by(HORIZONS, s => s.horizon),
    byKind: by(['signal', 'pick'] as const, s => s.pick ? 'pick' : 'signal'),
    byDirection: by(['LONG', 'SHORT'] as const, s => s.direction),
    byDay: by(['0', '1', '2', '3', '4', '5', '6'] as const, s => String(new Date(s.createdAt * 1000).getDay()) as '0'),
    methods, curve, maxDrawdownR: round(maxDD), maxLossStreak,
    best: sorted[0] ?? null, worst: sorted.length > 1 ? sorted[sorted.length - 1] : null,
    signals: xs,
  };
}
export type Report = ReturnType<typeof report>;
