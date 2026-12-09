/* מנוע המחקר — חישוב סיבתי של כל שיטה על כל נר.
   כל ערך באינדקס i נקבע רק מנרות 0..i (שיא/שפל מאושר רק 3 נרות אחרי שנוצר; טווח גבוה — רק נרות שנסגרו).
   כך הבדיקה ההיסטורית רואה בדיוק את מה שהמערכת הייתה רואה בזמן אמת — בלי Look-Ahead. */
import type { Candle } from '../types';
import { atr as atrSeries, ema, macd as macdSeries, rsi as rsiSeries } from '../indicators';

export const METHOD_IDS = ['fvg', 'ob', 'bos', 'choch', 'sweep', 'sr', 'rsi', 'macd', 'ema', 'atr', 'fib', 'candle', 'mtf', 'news'] as const;
export type MethodId = typeof METHOD_IDS[number];

/** event = אירוע בנר מסוים (תקף W נרות); state = מצב מתמשך; filter = לא קובע כיוון, רק מאפשר */
export const METHOD_KIND: Record<MethodId, 'event' | 'state' | 'filter'> = {
  fvg: 'event', ob: 'event', bos: 'event', choch: 'event', sweep: 'event', sr: 'event', rsi: 'event', macd: 'event',
  ema: 'state', atr: 'filter', fib: 'event', candle: 'event', mtf: 'state', news: 'filter',
};
/** חדשות: אין מקור נתונים מחובר — השיטה לא נבדקת (לא ממציאים נתונים) */
export const METHOD_AVAILABLE: Record<MethodId, boolean> = Object.fromEntries(METHOD_IDS.map(m => [m, m !== 'news'])) as Record<MethodId, boolean>;
export const ACTIVE_METHODS = METHOD_IDS.filter(m => METHOD_AVAILABLE[m]);

export const REGIMES = {
  trend: ['up', 'down', 'range'],
  vol: ['high', 'normal', 'low'],
  session: ['asia_open', 'europe_open', 'us_open', 'other'],
  event: ['breakout', 'reversal', 'none'],
} as const;
export type RegimeKind = keyof typeof REGIMES;

export interface Features {
  n: number;
  time: Float64Array; open: Float64Array; high: Float64Array; low: Float64Array; close: Float64Array;
  atr: Float64Array; rsi: Float64Array; macdHist: Float64Array; ema20: Float64Array; ema50: Float64Array; ema200: Float64Array;
  /** אינדקס האירוע האחרון (≤ i) לכל שיטה ולכל כיוון; -1 = אין. לשיטות מצב: מתי המצב התחיל (או -1 אם לא פעיל) */
  lastUp: Record<MethodId, Int32Array>;
  lastDn: Record<MethodId, Int32Array>;
  /** לשיטות filter: 1 = מאפשר */
  pass: Partial<Record<MethodId, Uint8Array>>;
  regime: Record<RegimeKind, Uint8Array>;
  /** מסנן תנודתיות: טווח נר ממוצע ב-4 הנרות האחרונים ÷ הממוצע ב-96 הנרות שלפניהם (1 = רגיל, 2 = כפול) */
  volRatio: Float32Array;
  /** מסנן מיצוי: תנועת המחיר ב-6 הנרות האחרונים ביחידות ATR (חיובי = עלייה) */
  move: Float32Array;
  /** תחילת הנתונים השמישים (חימום אינדיקטורים) */
  warm: number;
}

const R = 3; // נרות אישור לשיא/שפל
const nz = (v: number | null | undefined) => (v == null ? NaN : v);

/** מחזיר את שעת UTC של סגירת הנר — לזיהוי פתיחות מסחר (לא מתחשב בשעון קיץ) */
function session(closeTime: number): number {
  const h = new Date(closeTime * 1000).getUTCHours();
  if (h >= 23 || h < 2) return 0;     // פתיחת אסיה (טוקיו)
  if (h >= 7 && h < 10) return 1;     // פתיחת אירופה (לונדון)
  if (h >= 13 && h < 16) return 2;    // פתיחת ארה״ב (ניו יורק)
  return 3;
}

/**
 * @param c נרות סגורים בלבד, לפי סדר זמן
 * @param tfSec אורך נר בשניות
 * @param htfMult כמה נרות בסיס בנר של טווח הזמן הגבוה (לשיטת MTF)
 */
export function computeFeatures(c: Candle[], tfSec: number, htfMult = 4): Features {
  const n = c.length;
  const time = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), close = new Float64Array(n);
  c.forEach((k, i) => { time[i] = k.time; open[i] = k.open; high[i] = k.high; low[i] = k.low; close[i] = k.close; });
  const closes = Array.from(close);
  const A = atrSeries(c, 14), RS = rsiSeries(closes, 14), M = macdSeries(closes), E20 = ema(closes, 20), E50 = ema(closes, 50), E200 = ema(closes, 200);
  const f = <T>(s: (number | null)[]) => Float64Array.from(s, v => nz(v));
  const atr = f(A), rsi = f(RS), macdHist = f(M.hist), ema20 = f(E20), ema50 = f(E50), ema200 = f(E200);

  const mk = () => Object.fromEntries(METHOD_IDS.map(m => [m, new Int32Array(n).fill(-1)])) as Record<MethodId, Int32Array>;
  const lastUp = mk(), lastDn = mk();
  const atrPass = new Uint8Array(n);
  const regime = { trend: new Uint8Array(n), vol: new Uint8Array(n), session: new Uint8Array(n), event: new Uint8Array(n) };

  // מצב פנימי
  let hi: { p: number; i: number; broken: boolean } | null = null, lo: { p: number; i: number; broken: boolean } | null = null;
  let trend = 0;
  const swingLows: number[] = [], swingHighs: number[] = []; // מחירי שיאים/שפלים מאושרים (אחרונים)
  const swings: { p: number; i: number; t: 'h' | 'l' }[] = [];
  type Z = { dir: 1 | -1; top: number; bottom: number; born: number; touched: boolean; dead: boolean };
  const fvgs: Z[] = [], obs: Z[] = [];
  let fibLegKey = -1, fibTouched = false;
  let bosAt = -1e9, chochAt = -1e9;
  // טווח גבוה: נרות שנבנים מנרות הבסיס, נחשבים רק אחרי שנסגרו
  const htfBucket = tfSec * htfMult;
  let curBucket = -1, curClose = NaN;
  const htfCloses: number[] = [];
  let htfE20 = NaN, htfE50 = NaN, htfState = 0, htfSince = -1;
  const atrWin: number[] = [];

  const setEvt = (arr: Int32Array, i: number) => { arr[i] = i; };

  for (let i = 0; i < n; i++) {
    // ברירת מחדל: ממשיכים את האירוע האחרון
    if (i > 0) for (const m of METHOD_IDS) { lastUp[m][i] = lastUp[m][i - 1]; lastDn[m][i] = lastDn[m][i - 1]; }
    const a = atr[i];

    // ── שיא/שפל שמאושר עכשיו (מרכזו ב-i-R) ──
    const j = i - R;
    if (j >= R) {
      let isH = true, isL = true;
      for (let k = j - R; k <= j + R; k++) {
        if (k === j) continue;
        if (k < j ? high[k] > high[j] : high[k] >= high[j]) isH = false;
        if (k < j ? low[k] < low[j] : low[k] <= low[j]) isL = false;
      }
      if (isH) { hi = { p: high[j], i: j, broken: false }; swingHighs.push(high[j]); swings.push({ p: high[j], i: j, t: 'h' }); if (swingHighs.length > 12) swingHighs.shift(); }
      if (isL) { lo = { p: low[j], i: j, broken: false }; swingLows.push(low[j]); swings.push({ p: low[j], i: j, t: 'l' }); if (swingLows.length > 12) swingLows.shift(); }
      if (swings.length > 40) swings.shift();
    }

    if (isFinite(a)) {
      // ── Liquidity Sweep: פתיל מעבר לשיא/שפל מאושר וסגירה בחזרה פנימה ──
      if (hi && !hi.broken && high[i] > hi.p && close[i] < hi.p) setEvt(lastDn.sweep, i);
      if (lo && !lo.broken && low[i] < lo.p && close[i] > lo.p) setEvt(lastUp.sweep, i);

      // ── BOS / CHoCH: סגירה מעבר לשיא/שפל מאושר ──
      const breakTo = (dir: 1 | -1, swingIdx: number) => {
        const isChoch = trend === -dir;
        if (dir === 1) setEvt(isChoch ? lastUp.choch : lastUp.bos, i); else setEvt(isChoch ? lastDn.choch : lastDn.bos, i);
        if (isChoch) chochAt = i; else bosAt = i;
        trend = dir;
        // Order Block: הנר ההפוך האחרון לפני הקצה של התנועה ששברה
        let ext = swingIdx;
        for (let k = swingIdx; k <= i; k++) if (dir === 1 ? low[k] < low[ext] : high[k] > high[ext]) ext = k;
        for (let k = ext; k >= Math.max(0, ext - 10); k--) {
          if (dir === 1 ? close[k] < open[k] : close[k] > open[k]) { obs.push({ dir, top: high[k], bottom: low[k], born: i, touched: false, dead: false }); break; }
        }
      };
      if (hi && !hi.broken && close[i] > hi.p) { hi.broken = true; breakTo(1, hi.i); }
      if (lo && !lo.broken && close[i] < lo.p) { lo.broken = true; breakTo(-1, lo.i); }

      // ── FVG: פער בין נר i-2 לנר i (נוצר בסגירת i) ──
      if (i >= 2) {
        if (low[i] > high[i - 2] && low[i] - high[i - 2] >= a * 0.15) fvgs.push({ dir: 1, top: low[i], bottom: high[i - 2], born: i, touched: false, dead: false });
        else if (high[i] < low[i - 2] && low[i - 2] - high[i] >= a * 0.15) fvgs.push({ dir: -1, top: low[i - 2], bottom: high[i], born: i, touched: false, dead: false });
      }
      // חזרה ראשונה לאזור (Retest) = אירוע כניסה
      const retest = (zs: Z[], up: Int32Array, dn: Int32Array) => {
        for (const z of zs) {
          if (z.dead || z.born >= i) continue;
          if (i - z.born > 100) { z.dead = true; continue; }
          if (z.dir === 1) {
            if (close[i] < z.bottom) { z.dead = true; continue; }
            if (!z.touched && low[i] <= z.top) { z.touched = true; setEvt(up, i); }
          } else {
            if (close[i] > z.top) { z.dead = true; continue; }
            if (!z.touched && high[i] >= z.bottom) { z.touched = true; setEvt(dn, i); }
          }
        }
        while (zs.length > 20) zs.shift();
      };
      retest(fvgs, lastUp.fvg, lastDn.fvg);
      retest(obs, lastUp.ob, lastDn.ob);

      // ── תמיכה/התנגדות: נגיעה בשפל/שיא מאושר קודם והחזקה ──
      const tol = a * 0.25;
      if (swingLows.some(L => low[i] <= L + tol && low[i] >= L - tol * 2 && close[i] > L)) setEvt(lastUp.sr, i);
      if (swingHighs.some(H => high[i] >= H - tol && high[i] <= H + tol * 2 && close[i] < H)) setEvt(lastDn.sr, i);

      // ── פיבונאצ'י: תיקון ל-50%–61.8% של התנועה האחרונה (≥3 ATR) ──
      let leg: { a: { p: number; i: number; t: string }; b: { p: number; i: number; t: string } } | null = null;
      for (let k = swings.length - 1; k > 0 && !leg; k--) {
        const b = swings[k];
        for (let q = k - 1; q >= 0; q--) { const s = swings[q]; if (s.t !== b.t && Math.abs(b.p - s.p) >= a * 3) { leg = { a: s, b }; break; } }
      }
      if (leg) {
        const key = leg.b.i * 2 + (leg.b.t === 'h' ? 1 : 0);
        if (key !== fibLegKey) { fibLegKey = key; fibTouched = false; }
        const H = Math.max(leg.a.p, leg.b.p), L = Math.min(leg.a.p, leg.b.p), rng = H - L;
        if (!fibTouched && leg.b.t === 'h' && low[i] <= H - 0.5 * rng && close[i] >= H - 0.618 * rng) { fibTouched = true; setEvt(lastUp.fib, i); }
        if (!fibTouched && leg.b.t === 'l' && high[i] >= L + 0.5 * rng && close[i] <= L + 0.618 * rng) { fibTouched = true; setEvt(lastDn.fib, i); }
      }

      // ── תבניות נרות ──
      if (i >= 2) {
        const body = Math.abs(close[i] - open[i]), rng = high[i] - low[i] || 1e-9;
        const upper = high[i] - Math.max(open[i], close[i]), lower = Math.min(open[i], close[i]) - low[i];
        const pBull = close[i - 1] > open[i - 1], pBear = close[i - 1] < open[i - 1];
        const ppBody = Math.abs(close[i - 2] - open[i - 2]), pBody = Math.abs(close[i - 1] - open[i - 1]);
        const bullEng = pBear && close[i] > open[i] && open[i] <= close[i - 1] && close[i] >= open[i - 1] && body > a * 0.3;
        const bearEng = pBull && close[i] < open[i] && open[i] >= close[i - 1] && close[i] <= open[i - 1] && body > a * 0.3;
        const hammer = lower >= 2 * body && upper <= 0.25 * rng && rng > a * 0.5;
        const star = upper >= 2 * body && lower <= 0.25 * rng && rng > a * 0.5;
        const morning = close[i - 2] < open[i - 2] && pBody < ppBody * 0.4 && close[i] > open[i] && close[i] > (open[i - 2] + close[i - 2]) / 2 && ppBody > a * 0.5;
        const evening = close[i - 2] > open[i - 2] && pBody < ppBody * 0.4 && close[i] < open[i] && close[i] < (open[i - 2] + close[i - 2]) / 2 && ppBody > a * 0.5;
        if (bullEng || hammer || morning) setEvt(lastUp.candle, i);
        if (bearEng || star || evening) setEvt(lastDn.candle, i);
      }
    }

    // ── RSI: חזרה ממכירת יתר / קניית יתר ──
    if (i > 0 && isFinite(rsi[i - 1])) {
      if (rsi[i - 1] < 30 && rsi[i] >= 30) setEvt(lastUp.rsi, i);
      if (rsi[i - 1] > 70 && rsi[i] <= 70) setEvt(lastDn.rsi, i);
    }
    // ── MACD: חציית ההיסטוגרמה את האפס ──
    if (i > 0 && isFinite(macdHist[i - 1])) {
      if (macdHist[i - 1] <= 0 && macdHist[i] > 0) setEvt(lastUp.macd, i);
      if (macdHist[i - 1] >= 0 && macdHist[i] < 0) setEvt(lastDn.macd, i);
    }
    // ── EMA: מגמה (מצב) ──
    const emaUp = i >= 5 && close[i] > ema50[i] && ema20[i] > ema50[i] && ema50[i] > ema50[i - 5];
    const emaDn = i >= 5 && close[i] < ema50[i] && ema20[i] < ema50[i] && ema50[i] < ema50[i - 5];
    lastUp.ema[i] = emaUp ? (i > 0 && lastUp.ema[i - 1] !== -1 ? lastUp.ema[i - 1] : i) : -1;
    lastDn.ema[i] = emaDn ? (i > 0 && lastDn.ema[i - 1] !== -1 ? lastDn.ema[i - 1] : i) : -1;

    // ── ATR: תנודתיות מעל החציון של 100 הנרות האחרונים ──
    if (isFinite(a)) {
      atrWin.push(a); if (atrWin.length > 100) atrWin.shift();
      const sorted = [...atrWin].sort((x, y) => x - y);
      const med = sorted[sorted.length >> 1];
      atrPass[i] = atrWin.length >= 50 && a > med ? 1 : 0;
      const pct = sorted.findIndex(v => v >= a) / sorted.length;
      regime.vol[i] = atrWin.length < 50 ? 1 : pct >= 0.7 ? 0 : pct <= 0.3 ? 2 : 1;
    } else regime.vol[i] = 1;

    // ── MTF: מצב הטווח הגבוה לפי נרות שנסגרו בלבד ──
    const b = Math.floor(time[i] / htfBucket);
    if (b !== curBucket) {
      if (curBucket !== -1 && isFinite(curClose)) {
        htfCloses.push(curClose);
        const k20 = 2 / 21, k50 = 2 / 51;
        htfE20 = isFinite(htfE20) ? curClose * k20 + htfE20 * (1 - k20) : curClose;
        htfE50 = isFinite(htfE50) ? curClose * k50 + htfE50 * (1 - k50) : curClose;
        const st = htfCloses.length >= 50 ? (curClose > htfE50 && htfE20 > htfE50 ? 1 : curClose < htfE50 && htfE20 < htfE50 ? -1 : 0) : 0;
        if (st !== htfState) { htfState = st; htfSince = i; }
      }
      curBucket = b;
    }
    curClose = close[i];
    // נר הטווח הגבוה הנוכחי נסגר בסגירת הנר הזה?
    if (Math.floor((time[i] + tfSec) / htfBucket) !== b) {
      htfCloses.push(curClose);
      const k20 = 2 / 21, k50 = 2 / 51;
      htfE20 = isFinite(htfE20) ? curClose * k20 + htfE20 * (1 - k20) : curClose;
      htfE50 = isFinite(htfE50) ? curClose * k50 + htfE50 * (1 - k50) : curClose;
      const st = htfCloses.length >= 50 ? (curClose > htfE50 && htfE20 > htfE50 ? 1 : curClose < htfE50 && htfE20 < htfE50 ? -1 : 0) : 0;
      if (st !== htfState) { htfState = st; htfSince = i; }
      curClose = NaN; // כבר נספר
    }
    lastUp.mtf[i] = htfState === 1 ? htfSince : -1;
    lastDn.mtf[i] = htfState === -1 ? htfSince : -1;

    // ── מצב שוק ──
    const slope = i >= 20 ? ema50[i] - ema50[i - 20] : NaN;
    regime.trend[i] = isFinite(slope) && isFinite(a) ? (ema20[i] > ema50[i] && slope > 0.5 * a ? 0 : ema20[i] < ema50[i] && slope < -0.5 * a ? 1 : 2) : 2;
    regime.session[i] = session(time[i] + tfSec);
    regime.event[i] = i - chochAt <= 5 ? 1 : i - bosAt <= 5 ? 0 : 2;
  }
  // ── מסננים (השערות מהלילה הראשון) — רק מנתונים עד הנר הנוכחי ──
  const volRatio = new Float32Array(n).fill(NaN), move = new Float32Array(n).fill(NaN);
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) tr[i] = i ? Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1])) : high[i] - low[i];
  let shortSum = 0, longSum = 0;
  for (let i = 0; i < n; i++) {
    shortSum += tr[i]; if (i >= 4) shortSum -= tr[i - 4];
    if (i >= 4) { longSum += tr[i - 4]; if (i >= 100) longSum -= tr[i - 100]; }
    if (i >= 99 && longSum > 0) volRatio[i] = (shortSum / 4) / (longSum / 96);
    if (i >= 6 && atr[i] > 0) move[i] = (close[i] - close[i - 6]) / atr[i];
  }
  return {
    n, time, open, high, low, close, atr, rsi, macdHist, ema20, ema50, ema200, lastUp, lastDn,
    pass: { atr: atrPass }, regime, volRatio, move, warm: Math.min(n, 250),
  };
}

/** האם השיטה פעילה בכיוון dir בנר i (אירוע — בתוך חלון W נרות) */
export function active(F: Features, m: MethodId, dir: 1 | -1, i: number, W: number): boolean {
  const kind = METHOD_KIND[m];
  if (kind === 'filter') return m === 'atr' ? F.pass.atr![i] === 1 : false;
  const last = (dir === 1 ? F.lastUp : F.lastDn)[m][i];
  if (last < 0) return false;
  return kind === 'state' ? true : i - last <= W;
}
