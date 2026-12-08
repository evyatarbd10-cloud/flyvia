/* צילום מצב קבוע בכניסה לעסקה + ניתוח אוטומטי אחרי שהיא נסגרת.
   הצילום נשמר יחד עם התחזית (append-only) ולא מחושב מחדש אחר כך. */
import type { Analysis, Candle, ForecastOutcome, Msg, StoredForecast, TF } from '../../shared/types';
import { computeFeatures, REGIMES } from '../../shared/research/features';
import { methodOf } from '../../shared/report';
import type { Lesson } from '../../shared/research/types';
import { HORIZON_TF } from '../../shared/forecast';
import type { MarketHub } from '../market';

export interface Snapshot {
  v: 1; strategy: string; takenAt: number;
  price: number; spread: number | null;
  tfs: Partial<Record<TF, { state: string; trend: number; rsi: number; atr: number; macdHist: number; ema20: number; ema50: number; ema200: number | null; price: number }>>;
  atrPctl: number | null;
  levels: { price: number; kind: string; touches: number }[];
  zones: { type: string; dir: number; top: number; bottom: number; state: string }[];
  fib: { from: number; to: number; dir: number } | null;
  structure: { type: string; dir: number; level: number; time: number }[];
  regime: { trend: string; vol: string; session: string; event: string } | null;
  news: 'unavailable';
  candles: { tf: TF; t: number[]; o: number[]; h: number[]; l: number[]; c: number[] };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const pick = (a: Analysis) => ({ state: a.state, trend: a.trend, rsi: r2(a.rsi), atr: r2(a.atr), macdHist: r2(a.macd.hist), ema20: r2(a.ema.e20), ema50: r2(a.ema.e50), ema200: a.ema.e200 == null ? null : r2(a.ema.e200), price: r2(a.price) });

export function buildSnapshot(hub: MarketHub, f: StoredForecast): Snapshot {
  const tf = HORIZON_TF[f.horizon].tf;
  const A = hub.analyses[tf];
  const tfs: Snapshot['tfs'] = {};
  for (const k of ['5m', '15m', '1h', '4h', '1d'] as TF[]) { const a = hub.analyses[k]; if (a) tfs[k] = pick(a); }
  const cs: Candle[] = (hub.candles[tf] || []).filter(k => k.complete);
  let regime: Snapshot['regime'] = null, atrPctl: number | null = null;
  if (cs.length >= 300) {
    const F = computeFeatures(cs.slice(-700), ({ '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 } as Record<string, number>)[tf] || 900, 4);
    const i = F.n - 1;
    regime = { trend: REGIMES.trend[F.regime.trend[i]], vol: REGIMES.vol[F.regime.vol[i]], session: REGIMES.session[F.regime.session[i]], event: REGIMES.event[F.regime.event[i]] };
    const win = Array.from(F.atr.slice(Math.max(0, i - 199), i + 1)).filter(isFinite).sort((a, b) => a - b);
    atrPctl = win.length ? r2(win.findIndex(v => v >= F.atr[i]) / win.length) : null;
  }
  const last = cs.slice(-60);
  const tick = hub.tick;
  return {
    v: 1, strategy: f.pick ? 'engine-v1/daily-pick' : 'engine-v1', takenAt: Date.now() / 1000,
    price: f.price, spread: tick ? r2(tick.ask - tick.bid) : null,
    tfs, atrPctl,
    levels: (A?.levels || []).map(l => ({ price: r2(l.price), kind: l.kind, touches: l.touches })),
    zones: (A?.zones || []).slice(0, 12).map(z => ({ type: z.type, dir: z.dir, top: r2(z.top), bottom: r2(z.bottom), state: z.state })),
    fib: A?.fib ? { from: r2(A.fib.from), to: r2(A.fib.to), dir: A.fib.dir } : null,
    structure: (A?.structure || []).slice(-4).map(e => ({ type: e.type, dir: e.dir, level: r2(e.level), time: e.time })),
    regime, news: 'unavailable',
    candles: { tf, t: last.map(k => k.time), o: last.map(k => r2(k.open)), h: last.map(k => r2(k.high)), l: last.map(k => r2(k.low)), c: last.map(k => r2(k.close)) },
  };
}

/** MFE/MAE: התנועה המקסימלית לטובת העסקה ונגדה, מנרות הדקה שבין הכניסה ליציאה */
export function excursion(m1: Candle[], f: StoredForecast, exitTime: number) {
  const dir = f.direction === 'LONG' ? 1 : -1, risk = Math.abs(f.price - (f.sl ?? f.price)) || 1;
  const xs = m1.filter(k => k.time >= f.createdAt - (f.createdAt % 60) + 60 && k.time <= exitTime);
  if (!xs.length) return { mfe: null, mae: null, mfeR: null, maeR: null };
  let mfe = 0, mae = 0, mfeFirst = true, firstFavR = 0;
  for (const k of xs) {
    const fav = dir === 1 ? k.high - f.price : f.price - k.low, adv = dir === 1 ? f.price - k.low : k.high - f.price;
    if (adv / risk >= 0.7 && mfe / risk < 1 && mfeFirst) { mfeFirst = false; firstFavR = mfe / risk; }
    mfe = Math.max(mfe, fav); mae = Math.max(mae, adv);
  }
  return { mfe: r2(mfe), mae: r2(mae), mfeR: r2(mfe / risk), maeR: r2(mae / risk), wentAgainstFirst: !mfeFirst, firstFavR };
}

/** ניתוח עסקה שהסתיימה. אינדיקציות בלבד — מתאם ולא סיבתיות; מסקנות נבדקות סטטיסטית במנוע השילובים */
export function analyzeTrade(f: StoredForecast & { snapshot?: Snapshot }, o: ForecastOutcome & { mfeR?: number | null; maeR?: number | null; wentAgainstFirst?: boolean }, prev: Lesson[], prevForecasts: Map<string, StoredForecast>): Lesson {
  const dir = f.direction === 'LONG' ? 1 : -1;
  const snap = f.snapshot;
  const notes: Msg[] = [];
  const htf = snap?.tfs[HORIZON_TF[f.horizon].htf];
  const againstHtf = htf ? (htf.state === 'bullish' ? dir === -1 : htf.state === 'bearish' ? dir === 1 : false) : null;
  if (againstHtf) notes.push({ key: 'ls.againstHtf', p: { tf: HORIZON_TF[f.horizon].htf } });

  const atrNow = snap?.tfs[HORIZON_TF[f.horizon].tf]?.atr ?? null;
  const stopDist = f.sl != null ? Math.abs(f.price - f.sl) : null;
  const stopAtr = atrNow && stopDist ? r2(stopDist / atrNow) : null;
  const stopVerdict = stopAtr == null ? null : stopAtr < 0.9 ? 'tight' : stopAtr > 3.2 ? 'wide' : 'ok';
  if (stopVerdict === 'tight') notes.push({ key: 'ls.stopTight', p: { v: stopAtr! } });
  if (stopVerdict === 'wide') notes.push({ key: 'ls.stopWide', p: { v: stopAtr! } });

  const mfeR = o.mfeR ?? null, maeR = o.maeR ?? null, rr = f.rr ?? null;
  let tpVerdict: Lesson['tpVerdict'] = null;
  if (mfeR != null && rr != null) {
    tpVerdict = o.result !== 'tp' && mfeR >= rr * 0.8 ? 'nearMiss' : o.result !== 'tp' && mfeR < rr * 0.35 ? 'unrealistic' : 'ok';
    if (tpVerdict === 'nearMiss') notes.push({ key: 'ls.nearMiss', p: { m: mfeR, t: rr } });
    if (tpVerdict === 'unrealistic' && o.result === 'expired') notes.push({ key: 'ls.tpFar', p: { m: mfeR, t: rr } });
  }
  let entryTiming: Lesson['entryTiming'] = null;
  if (o.wentAgainstFirst != null) {
    entryTiming = o.wentAgainstFirst && o.result === 'tp' ? 'early' : o.wentAgainstFirst && o.result === 'sl' && (mfeR ?? 0) < 0.3 ? 'early' : 'ok';
    // מאוחרת: לפני הכניסה המחיר כבר נע ≥1.5 ATR בכיוון העסקה, ואחריה כמעט לא התקדם
    const c = snap?.candles.c;
    if (c && c.length > 8 && atrNow && (c[c.length - 1] - c[c.length - 9]) * dir >= 1.5 * atrNow && (mfeR ?? 0) < 0.5) entryTiming = 'late';
    if (entryTiming !== 'ok') notes.push({ key: 'ls.' + entryTiming });
  }

  // אילו מדדים "צדקו": כיוון הציון שלהם מול התנועה בפועל
  const moved = Math.sign((o.exitPrice - f.price) * dir) * dir; // כיוון התנועה בפועל (1/-1)
  const useful: string[] = [], misleading: string[] = [];
  for (const x of f.factors) {
    if (Math.abs(x.score) < 0.2) continue;
    const m = methodOf(x.key) ?? x.key;
    (Math.sign(x.score) === moved ? useful : misleading).push(m);
  }

  // עסקאות דומות מהעבר (שכנים קרובים לפי ציוני המדדים וכיוון)
  const vec = (ff: StoredForecast) => Object.fromEntries(ff.factors.map(x => [x.key.replace(/(OB|OS|Demand|Supply|Both|Mid)$/, ''), x.score * (ff.direction === 'LONG' ? 1 : -1)]));
  const me = vec(f);
  const dist = (v: Record<string, number>) => Object.keys({ ...me, ...v }).reduce((s, k) => s + ((me[k] ?? 0) - (v[k] ?? 0)) ** 2, 0);
  const cands = prev.map(l => ({ l, f: prevForecasts.get(l.forecastId) })).filter(x => x.f && x.f.horizon === f.horizon) as { l: Lesson; f: StoredForecast }[];
  const near = cands.map(x => ({ ...x, d: dist(vec(x.f)) })).sort((a, b) => a.d - b.d).slice(0, 10);
  const similar = near.length >= 3 ? { n: near.length, winRate: near.filter(x => x.l.pnlR > 0).length / near.length } : null;
  if (similar) notes.push({ key: 'ls.similar', p: { n: similar.n, w: Math.round((similar.winRate ?? 0) * 100) } });

  // סיבת ההפסד: תנאי כניסה / תנאי שוק / ניהול
  let cause: Lesson['cause'] = 'none';
  if (o.pnlR <= 0) {
    if (againstHtf || entryTiming === 'early' || entryTiming === 'late') cause = 'entry';
    else if (stopVerdict === 'tight' || tpVerdict === 'unrealistic' || tpVerdict === 'nearMiss') cause = 'management';
    else cause = 'market';
    notes.push({ key: 'ls.cause.' + cause });
  }
  return {
    forecastId: f.id, at: Date.now() / 1000, result: o.result, pnlR: o.pnlR, mfeR, maeR, entryTiming, againstHtf,
    stopAtr, stopVerdict, tpVerdict, useful: [...new Set(useful)], misleading: [...new Set(misleading)], similar, cause, notes,
  };
}
