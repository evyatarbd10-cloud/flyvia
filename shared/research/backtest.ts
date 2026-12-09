/* בדיקה היסטורית של אסטרטגיה (שילוב שיטות) על הנתונים המחושבים.
   כללים שמרניים: כניסה בפתיחת הנר שאחרי האיתות (לא במחיר הסגירה שכבר ידוע), עלויות על כל עסקה,
   אם סטופ ויעד באותו נר — נספר סטופ, עסקה אחת בכל פעם (בלי חפיפה — עסקאות עצמאיות יותר). */
import { active, METHOD_KIND, REGIMES, type Features, type MethodId, type RegimeKind } from './features';
import { scaleExpire, scaleStart, scaleStep } from '../scaleout';
import { autocorr1, blockBootstrapCI, effectiveN, mean, pValuePositive, wilson } from './stats';

export interface StrategyDef {
  methods: MethodId[];
  /** true = האירועים חייבים להופיע בסדר שבו השיטות רשומות */
  ordered: boolean;
  tf: '5m' | '15m' | '1h';
  /** סטופ = slAtr × ATR; יעד = rr × סטופ */
  slAtr: number;
  rr: number;
  /** חלון בנרות שבו אירוע נחשב "פעיל" */
  window: number;
  /** יציאה בזמן אחרי מקסימום נרות */
  maxBars: number;
  /** שלושה יעדים: rr×⅓, rr×⅔, rr (עם rr=3 → 1R/2R/3R). שליש בכל יעד, סטופ לכניסה אחרי TP1 */
  scale?: boolean;
  /** מסננים: vol = לא נכנסים כשהתנודתיות גבוהה פי X מהרגיל; exhaust = לא נכנסים בכיוון תנועה של יותר מ-X ATR ב-6 נרות */
  filters?: { vol?: number; exhaust?: number } | null;
  /** מסחר רק במצב שוק מסוים (אסטרטגיה למצב שוק) */
  regime?: { kind: RegimeKind; value: number } | null;
}

export interface Costs { spread: number; slippage: number; commission: number }
export const costPerTrade = (c: Costs) => c.spread + 2 * c.slippage + c.commission;

export interface Trade {
  signal: number; entryIdx: number; exitIdx: number; dir: 1 | -1;
  entry: number; exit: number; sl: number; tp: number;
  result: 'tp' | 'sl' | 'timeout';
  /** בעסקה עם שלושה יעדים: כמה הושגו */
  tpHits?: number;
  /** רווח נקי בדולרים לאונקייה אחרי עלויות */
  pnl: number;
  /** רווח נקי ביחידות סיכון (R) */
  r: number;
  mfeR: number; maeR: number;
  regime: [number, number, number, number]; // trend, vol, session, event
}

export const defKey = (d: Pick<StrategyDef, 'methods' | 'ordered' | 'regime' | 'filters'>) =>
  (d.ordered ? d.methods.join('>') : [...d.methods].sort().join('+')) + (d.regime ? `@${d.regime.kind}:${REGIMES[d.regime.kind][d.regime.value]}` : '')
  + (d.filters?.vol ? `|vol${d.filters.vol}` : '') + (d.filters?.exhaust ? `|exh${d.filters.exhaust}` : '');

/** מצב הכניסה בנר i: מחזיר 1/-1 או 0 */
export function signalAt(F: Features, d: StrategyDef, i: number): 0 | 1 | -1 {
  if (d.regime && F.regime[d.regime.kind][i] !== d.regime.value) return 0;
  const dirs = d.methods.filter(m => METHOD_KIND[m] !== 'filter');
  if (!dirs.length) return 0;
  for (const dir of [1, -1] as const) {
    if (!d.methods.every(m => active(F, m, dir, i, d.window))) continue;
    if (d.ordered) {
      const L = dir === 1 ? F.lastUp : F.lastDn;
      let prev = -1, ok = true;
      for (const m of dirs) { const t = L[m][i]; if (t < prev) { ok = false; break; } prev = t; }
      if (!ok) continue;
    }
    return dir;
  }
  return 0;
}

/** מסננים: מחליטים אם לקחת איתות טרי — איתות שנחסם מדולג כולו (לא "נכנסים מאוחר יותר" כשהמסנן משתחרר) */
export function passFilters(F: Features, d: StrategyDef, i: number, dir: 1 | -1): boolean {
  if (d.filters?.vol && !(F.volRatio[i] <= d.filters.vol)) return false; // תנודתיות חריגה (או לא ידועה)
  if (d.filters?.exhaust && F.move[i] * dir > d.filters.exhaust) return false; // רודף אחרי תנועה שכבר קרתה
  return true;
}

export function backtest(F: Features, d: StrategyDef, costs: Costs, from: number, to: number): Trade[] {
  const out: Trade[] = [];
  const cost = costPerTrade(costs);
  const start = Math.max(from, F.warm, 1);
  let prevSig: 0 | 1 | -1 = start > 0 ? signalAt(F, d, start - 1) : 0;
  for (let i = start; i < to - 1; i++) {
    const s = signalAt(F, d, i);
    const fresh = s !== 0 && s !== prevSig; // רק כשהתנאי מתחיל — לא בכל נר שהוא נמשך
    prevSig = s;
    if (!fresh || !passFilters(F, d, i, s as 1 | -1)) continue;
    const a = F.atr[i];
    if (!(a > 0)) continue;
    const last = i + d.maxBars;
    if (last >= to) break; // העסקה חייבת להסתיים בתוך תקופת הבדיקה (בלי זליגה בין אימון לבדיקה)
    const dir = s, e = i + 1;
    const entry = F.open[e], risk = d.slAtr * a;
    const sl = entry - dir * risk, tp = entry + dir * risk * d.rr;
    let result: Trade['result'] = 'timeout', exit = F.close[last], x = last, mfe = 0, mae = 0, gross = 0, tpHits: number | undefined;
    const S = d.scale ? scaleStart(dir, entry, sl, [entry + dir * risk * d.rr / 3, entry + dir * risk * d.rr * 2 / 3, tp]) : null;
    for (let j = e; j <= last; j++) {
      const fav = dir === 1 ? F.high[j] - entry : entry - F.low[j];
      const adv = dir === 1 ? entry - F.low[j] : F.high[j] - entry;
      mfe = Math.max(mfe, fav); mae = Math.max(mae, adv);
      if (S) {
        scaleStep(S, F.high[j], F.low[j]);
        if (S.done) { result = S.closedBy === 'tp' ? 'tp' : 'sl'; exit = S.exit!; x = j; break; }
        continue;
      }
      const hitSl = dir === 1 ? F.low[j] <= sl : F.high[j] >= sl;
      const hitTp = dir === 1 ? F.high[j] >= tp : F.low[j] <= tp;
      if (hitSl) { result = 'sl'; exit = sl; x = j; break; }
      if (hitTp) { result = 'tp'; exit = tp; x = j; break; }
    }
    if (S) { scaleExpire(S, F.close[last]); gross = S.realized; tpHits = S.hits; }
    else gross = (exit - entry) * dir;
    // עלות אחת לעסקה (המרווח משולם פעם אחת על כל הגודל, גם כשסוגרים בחלקים)
    const pnl = gross - cost;
    out.push({
      ...(tpHits != null ? { tpHits } : {}),
      signal: i, entryIdx: e, exitIdx: x, dir, entry, exit, sl, tp, result, pnl, r: pnl / risk,
      mfeR: mfe / risk, maeR: mae / risk,
      regime: [F.regime.trend[i], F.regime.vol[i], F.regime.session[i], F.regime.event[i]],
    });
    i = x; // עסקה אחת בכל פעם
    prevSig = signalAt(F, d, Math.min(x, to - 1));
  }
  return out;
}

export interface Metrics {
  n: number; wins: number; winRate: number | null; winCI: [number, number];
  avgWinR: number; avgLossR: number; avgWin$: number; avgLoss$: number;
  netR: number; net$: number; pf: number | null; expectancy: number; expCI: [number, number];
  maxDD: number; maxLossStreak: number; rr: number; autocorr: number; nEff: number; p: number;
  tp: number; sl: number; timeout: number;
}

/** הצלחה = רווח נקי אחרי עלויות (כולל עסקאות שנסגרו בזמן). זו ההגדרה היחידה — לא משנים אותה כדי להגיע ליעד */
export function metrics(ts: Trade[], withCI = false): Metrics {
  const rs = ts.map(t => t.r);
  const wins = ts.filter(t => t.pnl > 0), losses = ts.filter(t => t.pnl <= 0);
  const gw = wins.reduce((s, t) => s + t.r, 0), gl = -losses.reduce((s, t) => s + t.r, 0);
  let cum = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0;
  for (const t of ts) { cum += t.r; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum); streak = t.pnl <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); }
  const ac = autocorr1(ts.map(t => (t.pnl > 0 ? 1 : 0)));
  const nEff = effectiveN(ts.length, autocorr1(rs));
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    n: ts.length, wins: wins.length, winRate: ts.length ? wins.length / ts.length : null, winCI: wilson(wins.length, ts.length),
    avgWinR: r2(wins.length ? gw / wins.length : 0), avgLossR: r2(losses.length ? -gl / losses.length : 0),
    avgWin$: r2(wins.length ? mean(wins.map(t => t.pnl)) : 0), avgLoss$: r2(losses.length ? mean(losses.map(t => t.pnl)) : 0),
    netR: r2(cum), net$: r2(ts.reduce((s, t) => s + t.pnl, 0)), pf: gl > 0 ? r2(gw / gl) : gw > 0 ? null : 0,
    expectancy: r2(mean(rs)), expCI: withCI ? (blockBootstrapCI(rs).map(r2) as [number, number]) : [NaN, NaN],
    maxDD: r2(dd), maxLossStreak: maxStreak, rr: r2(ts.length ? mean(ts.map(t => Math.abs(t.tp - t.entry) / Math.abs(t.entry - t.sl))) : 0),
    autocorr: r2(ac), nEff: Math.round(nEff), p: pValuePositive(rs, nEff),
    tp: ts.filter(t => t.result === 'tp').length, sl: ts.filter(t => t.result === 'sl').length, timeout: ts.filter(t => t.result === 'timeout').length,
  };
}
