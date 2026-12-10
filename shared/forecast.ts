/* GOLD AI — מנוע התחזיות. משלב את הניתוח של טווח הזמן הראשי עם טווח זמן מאשר.
   ציון האיכות מודד התאמה בין האינדיקטורים — זו לא הסתברות להצלחה.
   כשאין התאמה מספקת, או שהסיכון/סיכוי לא משתלם — התחזית היא WAIT. */
import type { Analysis, Dir, Factor, Forecast, Horizon, Msg, TF, Zone } from './types';
import { TF_SEC } from './types';

export const HORIZON_TF: Record<Horizon, { tf: TF; htf: TF }> = {
  '5m': { tf: '5m', htf: '15m' },
  '15m': { tf: '15m', htf: '1h' },
  '1h': { tf: '1h', htf: '4h' },
  '4h': { tf: '4h', htf: '1d' },
  '24h': { tf: '1d', htf: '4h' },
};
/** תוקף תחזית: 6 נרות של טווח הזמן הראשי */
export const expirySec = (h: Horizon) => TF_SEC[HORIZON_TF[h].tf] * 6;

const W = { structure: 2, ema: 1.5, htf: 2, rsi: 1, macd: 1, location: 1.5, pattern: 0.75, breakout: 1 };
const clamp = (v: number, a = -1, b = 1) => Math.max(a, Math.min(b, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

function factors(A: Analysis, H: Analysis): Factor[] {
  const f: Factor[] = [];
  const P = A.price, n = A.series.times.length - 1;
  // 1. מבנה שוק
  const lastEv = A.structure[A.structure.length - 1];
  f.push({ key: 'f.structure', weight: W.structure, score: A.trend, p: lastEv ? { ev: lastEv.type, lvl: r2(lastEv.level), ago: n - lastEv.idx } : {} });
  // 2. ממוצעים נעים
  const above = [P > A.ema.e20, P > A.ema.e50, A.ema.e200 === null ? null : P > A.ema.e200].filter(v => v !== null) as boolean[];
  f.push({ key: 'f.ema', weight: W.ema, score: clamp((above.filter(Boolean).length * 2 - above.length) / above.length), p: { up: above.filter(Boolean).length, all: above.length } });
  // 3. טווח זמן מאשר
  f.push({ key: 'f.htf', weight: W.htf, score: H.state === 'bullish' ? 1 : H.state === 'bearish' ? -1 : 0, p: { tf: H.tf, st: H.state } });
  // 4. RSI
  const rs = A.rsi;
  const rsiScore = rs > 72 ? -0.3 : rs < 28 ? 0.3 : rs > 55 ? clamp((rs - 50) / 20) : rs < 45 ? clamp((rs - 50) / 20) : 0;
  f.push({ key: rs > 72 ? 'f.rsiOB' : rs < 28 ? 'f.rsiOS' : 'f.rsi', weight: W.rsi, score: rsiScore, p: { v: r2(rs) } });
  // 5. MACD
  const { hist, histPrev } = A.macd;
  const ms = hist > 0 ? (hist >= histPrev ? 1 : 0.3) : hist < 0 ? (hist <= histPrev ? -1 : -0.3) : 0;
  f.push({ key: 'f.macd', weight: W.macd, score: ms, p: { h: r2(hist) } });
  // 6. מיקום: ליד ביקוש/תמיכה או ליד היצע/התנגדות
  const near = A.atr * 0.5;
  const demand = A.zones.filter(z => z.dir === 1 && z.type !== 'liquidity' && P >= z.bottom - near && P <= z.top + near);
  const supply = A.zones.filter(z => z.dir === -1 && z.type !== 'liquidity' && P >= z.bottom - near && P <= z.top + near);
  const sup = A.levels.filter(l => l.kind === 'support' && P - l.price <= near);
  const res = A.levels.filter(l => l.kind === 'resistance' && l.price - P <= near);
  const bullLoc = demand.length + sup.length, bearLoc = supply.length + res.length;
  f.push({ key: bullLoc && !bearLoc ? 'f.locDemand' : bearLoc && !bullLoc ? 'f.locSupply' : bullLoc ? 'f.locBoth' : 'f.locMid', weight: W.location, score: bullLoc && !bearLoc ? 1 : bearLoc && !bullLoc ? -1 : 0 });
  // 7. תבנית נרות אחרונה
  const pat = A.patterns.filter(p => p.dir !== 0 && p.idx >= n - 1).pop();
  f.push({ key: pat ? 'f.pattern' : 'f.noPattern', weight: W.pattern, score: pat ? pat.dir : 0, p: pat ? { name: pat.name } : {} });
  // 8. פריצה / פריצת שווא
  const bo = A.breakouts.filter(b => b.idx >= n - 2).pop();
  f.push({ key: bo ? (bo.kind === 'breakout' ? 'f.breakout' : 'f.falseBreak') : 'f.noBreak', weight: W.breakout, score: bo ? bo.dir * (bo.kind === 'breakout' ? 1 : 0.7) : 0, p: bo ? { lvl: r2(bo.level) } : {} });
  return f;
}

/* רמות לעסקה: כניסה, סטופ ויעד, לפי מבנה השוק ולא לפי מרחק קבוע בלבד */
function levelsFor(A: Analysis, dir: Dir) {
  const P = A.price, a = A.atr;
  const zones = A.zones.filter(z => z.type !== 'liquidity');
  const protect = [
    ...A.levels.filter(l => (dir === 1 ? l.price < P : l.price > P)).map(l => l.price),
    ...zones.filter((z: Zone) => z.dir === dir && (dir === 1 ? z.top <= P + a * 0.2 : z.bottom >= P - a * 0.2)).map(z => (dir === 1 ? z.bottom : z.top)),
    ...A.swings.filter(s => (dir === 1 ? s.type === 'low' && s.price < P : s.type === 'high' && s.price > P)).slice(-3).map(s => s.price),
  ].sort((x, y) => dir === 1 ? y - x : x - y);
  // אזור כניסה: מהמחיר הנוכחי עד אזור הביקוש/היצע הקרוב (עד 0.6 ATR)
  const nearEdge = protect.find(p => Math.abs(P - p) <= a * 1.5);
  const zoneEdge = nearEdge !== undefined ? (dir === 1 ? Math.max(nearEdge, P - a * 0.6) : Math.min(nearEdge, P + a * 0.6)) : P - dir * a * 0.3;
  const entry: [number, number] = dir === 1 ? [zoneEdge, P] : [P, zoneEdge];
  const mid = (entry[0] + entry[1]) / 2;
  // סטופ: מעבר לרמה המבנית הקרובה שמחוץ לאזור הכניסה, בין 1 ל-3 ATR
  const beyond = protect.find(p => (dir === 1 ? p < entry[0] - a * 0.1 : p > entry[1] + a * 0.1));
  let sl = beyond !== undefined ? beyond - dir * a * 0.25 : mid - dir * a * 1.5;
  const dist = Math.abs(mid - sl);
  if (dist < a) sl = mid - dir * a;
  if (dist > a * 3) sl = mid - dir * a * 1.5;
  // הסיכון והיעדים נמדדים מהמחיר הנוכחי — שם העסקה נפתחת בפועל (לא מאמצע אזור הכניסה).
  // אחרת TP1 יוצא קרוב יותר מהסטופ, והיחס סיכון/סיכוי בפועל גרוע ממה שמוצג
  const risk = Math.abs(P - sl);
  // יעד: המכשול הקרוב בכיוון העסקה (התנגדות, היצע, נזילות)
  const obstacles = [
    ...A.levels.filter(l => (dir === 1 ? l.price > P : l.price < P)).map(l => l.price),
    ...A.zones.filter(z => z.dir === -dir && z.state !== 'swept' && (dir === 1 ? z.bottom > P : z.top < P)).map(z => (dir === 1 ? z.bottom : z.top)),
  ].sort((x, y) => dir === 1 ? x - y : y - x);
  const first = obstacles[0];
  const firstRR = first !== undefined ? Math.abs(first - P) / risk : Infinity;
  const target = obstacles.find(o => Math.abs(o - P) / risk >= 1.5);
  const tp = target ?? P + dir * risk * 2;
  const rr = Math.abs(tp - P) / risk;
  // שלושה יעדים: TP1 = 1R (אחריו הסטופ עובר לכניסה), TP2 = היעד לפי הרמות, TP3 = המכשול הבא (לפחות 1R אחרי TP2)
  const tp3 = obstacles.find(o => Math.abs(o - P) / risk >= rr + 1) ?? P + dir * risk * (rr + 1);
  const tps: [number, number, number] = [P + dir * risk, tp, tp3];
  return { entry, sl, tp, tps, rr, blockedBy: firstRR < 1.3 ? first : undefined };
}

function scored(A: Analysis, H: Analysis) {
  const fs = factors(A, H);
  const wsum = fs.reduce((s, f) => s + f.weight, 0);
  const score = fs.reduce((s, f) => s + f.score * f.weight, 0) / wsum;
  const sign = Math.sign(score);
  const voting = fs.filter(f => Math.abs(f.score) >= 0.2);
  const agreement = voting.length ? voting.filter(f => Math.sign(f.score) === sign).length / voting.length : 0;
  const quality = Math.round(100 * (0.55 * Math.min(1, Math.abs(score) / 0.6) + 0.45 * agreement));
  return { fs, score, sign, quality };
}

/** עסקת היום: כשאין מספיק איתותים, לוקחים את הכיוון שהאינדיקטורים נוטים אליו — גם אם לא עבר את כל המסננים.
    rank מדרג בין מועמדים (גבוה = פחות סתירות). המסננים שלא עברו נשמרים ב-waitReasons ומוצגים למשתמש. */
/** Lv (אופציונלי): ניתוח שממנו נלקחים מחיר הכניסה, הסטופ והיעדים (למשל 5 דקות לכל הטווחים). הכיוון — תמיד מ-A ו-H */
export function makePick(h: Horizon, A: Analysis, H: Analysis, now = Math.floor(Date.now() / 1000), Lv: Analysis = A): { f: Forecast; rank: number } | null {
  const { fs, score, sign, quality } = scored(A, H);
  if (Math.abs(score) < 0.05) return null; // אין שום נטייה — לא מנחשים
  const dir = sign as Dir;
  const L = levelsFor(Lv, dir);
  const fails: Msg[] = [];
  if (Math.abs(score) < 0.3) fails.push({ key: 'w.weak', p: { s: r2(score) } });
  if (quality < 60) fails.push({ key: 'w.mixed', p: { q: quality } });
  const htfDir = H.state === 'bullish' ? 1 : H.state === 'bearish' ? -1 : 0;
  if (htfDir && htfDir !== dir) fails.push({ key: 'w.htf', p: { tf: H.tf } });
  if (dir === 1 && A.rsi > 75) fails.push({ key: 'w.overbought', p: { v: r2(A.rsi) } });
  if (dir === -1 && A.rsi < 25) fails.push({ key: 'w.oversold', p: { v: r2(A.rsi) } });
  if (L.blockedBy !== undefined) fails.push({ key: 'w.noRoom', p: { lvl: r2(L.blockedBy) } });
  const rank = quality + (htfDir === dir ? 15 : htfDir ? -25 : 0) - (fails.some(x => x.key === 'w.overbought' || x.key === 'w.oversold') ? 20 : 0) - (L.blockedBy !== undefined ? 15 : 0);
  return {
    rank,
    f: {
      horizon: h, tf: A.tf, htf: H.tf, time: A.time, createdAt: now, price: Lv.price, score: r2(score), quality, factors: fs,
      direction: dir === 1 ? 'LONG' : 'SHORT',
      entry: [r2(L.entry[0]), r2(L.entry[1])], sl: r2(L.sl), tp: r2(L.tp), tps: L.tps.map(r2) as [number, number, number], rr: r2(L.rr),
      waitReasons: fails, alternative: null,
      invalidation: [{ key: 'inv.close', p: { lvl: r2(L.sl), tf: A.tf } }],
    },
  };
}

export function makeForecast(h: Horizon, A: Analysis, H: Analysis, now = Math.floor(Date.now() / 1000), Lv: Analysis = A): Forecast {
  const { fs, score, sign, quality } = scored(A, H);

  const waits: Msg[] = [];
  if (Math.abs(score) < 0.3) waits.push({ key: 'w.weak', p: { s: r2(score) } });
  if (quality < 60) waits.push({ key: 'w.mixed', p: { q: quality } });
  const htfDir = H.state === 'bullish' ? 1 : H.state === 'bearish' ? -1 : 0;
  if (htfDir && sign && htfDir !== sign) waits.push({ key: 'w.htf', p: { tf: H.tf } });
  if (sign === 1 && A.rsi > 75) waits.push({ key: 'w.overbought', p: { v: r2(A.rsi) } });
  if (sign === -1 && A.rsi < 25) waits.push({ key: 'w.oversold', p: { v: r2(A.rsi) } });

  const base = { horizon: h, tf: A.tf, htf: H.tf, time: A.time, createdAt: now, price: A.price, score: r2(score), quality, factors: fs };
  const nearSup = A.levels.filter(l => l.kind === 'support')[0]?.price, nearRes = A.levels.filter(l => l.kind === 'resistance')[0]?.price;

  if (sign !== 0 && !waits.length) {
    const dir = sign as Dir;
    const L = levelsFor(Lv, dir);
    if (L.blockedBy !== undefined) waits.push({ key: 'w.noRoom', p: { lvl: r2(L.blockedBy) } });
    else {
      const nextOpp = dir === 1 ? A.levels.filter(l => l.kind === 'support' && l.price < L.sl)[0]?.price : A.levels.filter(l => l.kind === 'resistance' && l.price > L.sl)[0]?.price;
      return {
        ...base, price: Lv.price,
        direction: dir === 1 ? 'LONG' : 'SHORT',
        entry: [r2(L.entry[0]), r2(L.entry[1])],
        sl: r2(L.sl), tp: r2(L.tp), tps: L.tps.map(r2) as [number, number, number], rr: r2(L.rr),
        waitReasons: [],
        alternative: { key: dir === 1 ? 'alt.long' : 'alt.short', p: { lvl: r2(L.sl), to: nextOpp !== undefined ? r2(nextOpp) : '—' } },
        invalidation: [
          { key: 'inv.close', p: { lvl: r2(L.sl), tf: A.tf } },
          { key: dir === 1 ? 'inv.chochDown' : 'inv.chochUp', p: { tf: A.tf } },
          { key: 'inv.htf', p: { tf: H.tf } },
        ],
      };
    }
  }
  return {
    ...base,
    direction: 'WAIT', entry: null, sl: null, tp: null, rr: null,
    waitReasons: waits.length ? waits : [{ key: 'w.weak', p: { s: r2(score) } }],
    alternative: { key: 'alt.wait', p: { up: nearRes !== undefined ? r2(nearRes) : '—', down: nearSup !== undefined ? r2(nearSup) : '—' } },
    invalidation: [],
  };
}

/** תחזית WAIT כשאין נתונים אמינים (ניתוק, שוק סגור) */
export function blockedForecast(h: Horizon, reason: 'w.disconnected' | 'w.closed' | 'w.noData', price: number, now = Math.floor(Date.now() / 1000)): Forecast {
  const { tf, htf } = HORIZON_TF[h];
  return { horizon: h, tf, htf, time: now, createdAt: now, price, direction: 'WAIT', score: 0, quality: 0, entry: null, sl: null, tp: null, rr: null, factors: [], waitReasons: [{ key: reason }], alternative: null, invalidation: [] };
}
