/* GoldPulse — שיטות מסחר יומי. כל שיטה מחזירה מערך איתותים: 1 = קנייה, -1 = מכירה, 0 = אין.
   האיתות נקבע רק בסגירת נר, בלי להציץ לנרות עתידיים. */

function computeIndicators(c) {
  const closes = c.map(k => k.close);
  return {
    closes,
    ema9: ema(closes, 9), ema21: ema(closes, 21), ema50: ema(closes, 50),
    rsi: rsi(closes, 14),
    macd: macd(closes),
    bb: bollinger(closes, 20, 2),
    atr: atr(c, 14),
    vwap: vwap(c),
    stoch: stochastic(c),
    st: supertrend(c, 10, 3),
    dc: donchian(c, 20),
    pivots: dailyPivots(c),
  };
}

const crossUp = (a, b, i) => a[i - 1] !== null && b[i - 1] !== null && a[i] !== null && b[i] !== null && a[i - 1] <= b[i - 1] && a[i] > b[i];
const crossDown = (a, b, i) => crossUp(b, a, i);

function barSeconds(c) {
  if (c.length < 2) return 60;
  return c[c.length - 1].time - c[c.length - 2].time;
}

const STRATEGIES = [
  {
    id: 'ema', name: 'חציית ממוצעים נעים', family: 'מגמה',
    how: 'ממוצע נע מהיר (EMA 9) חוצה את האיטי (EMA 21). חצייה כלפי מעלה = קנייה, כלפי מטה = מכירה. השיטה הבסיסית לזיהוי תחילת מגמה.',
    run: (c, I) => c.map((_, i) => i < 1 ? 0 : crossUp(I.ema9, I.ema21, i) ? 1 : crossDown(I.ema9, I.ema21, i) ? -1 : 0),
  },
  {
    id: 'macd', name: 'MACD', family: 'מומנטום',
    how: 'קו ה-MACD (12/26) חוצה את קו האות (9). מראה שינוי בתנופה של המחיר.',
    run: (c, I) => c.map((_, i) => i < 1 ? 0 : crossUp(I.macd.line, I.macd.signal, i) ? 1 : crossDown(I.macd.line, I.macd.signal, i) ? -1 : 0),
  },
  {
    id: 'rsi', name: 'RSI — קניית־יתר ומכירת־יתר', family: 'היפוך',
    how: 'RSI (14) יוצא מאזור מכירת־יתר (מתחת ל-30) = קנייה, יוצא מאזור קניית־יתר (מעל 70) = מכירה.',
    run: (c, I) => c.map((_, i) => {
      const a = I.rsi[i - 1], b = I.rsi[i];
      if (a === null || b === null) return 0;
      return a < 30 && b >= 30 ? 1 : a > 70 && b <= 70 ? -1 : 0;
    }),
  },
  {
    id: 'bbrev', name: 'בולינגר — חזרה לממוצע', family: 'היפוך',
    how: 'המחיר יצא מתחת לרצועת בולינגר התחתונה וחזר פנימה = קנייה; יצא מעל העליונה וחזר = מכירה.',
    run: (c, I) => c.map((k, i) => {
      const { upper, lower } = I.bb;
      if (i < 1 || lower[i] === null || lower[i - 1] === null) return 0;
      if (c[i - 1].close < lower[i - 1] && k.close > lower[i]) return 1;
      if (c[i - 1].close > upper[i - 1] && k.close < upper[i]) return -1;
      return 0;
    }),
  },
  {
    id: 'squeeze', name: 'בולינגר — פריצה אחרי כיווץ', family: 'פריצה',
    how: 'כשהרצועות מתכווצות לרמה הצרה ביותר ב-100 נרות (שקט לפני סערה), סגירה מחוץ לרצועה מסמנת את כיוון הפריצה.',
    run: (c, I) => {
      const w = I.bb.width;
      return c.map((k, i) => {
        if (i < 100 || w[i - 1] === null) return 0;
        let min = Infinity;
        for (let j = i - 100; j < i; j++) if (w[j] !== null) min = Math.min(min, w[j]);
        if (w[i - 1] > min * 1.15) return 0;
        if (k.close > I.bb.upper[i]) return 1;
        if (k.close < I.bb.lower[i]) return -1;
        return 0;
      });
    },
  },
  {
    id: 'vwap', name: 'חציית VWAP', family: 'מגמה',
    how: 'VWAP הוא המחיר הממוצע של היום משוקלל בנפח — הקו שהסוחרים המוסדיים מסתכלים עליו. סגירה מעליו = קנייה, מתחתיו = מכירה (רק עם אישור של EMA 21).',
    run: (c, I) => c.map((k, i) => {
      if (i < 1 || I.ema21[i] === null) return 0;
      const sameDay = Math.floor(k.time / 86400) === Math.floor(c[i - 1].time / 86400);
      if (!sameDay) return 0;
      if (c[i - 1].close <= I.vwap[i - 1] && k.close > I.vwap[i] && k.close > I.ema21[i]) return 1;
      if (c[i - 1].close >= I.vwap[i - 1] && k.close < I.vwap[i] && k.close < I.ema21[i]) return -1;
      return 0;
    }),
  },
  {
    id: 'stoch', name: 'סטוכסטיק', family: 'היפוך',
    how: 'קו %K חוצה את %D מתחת ל-20 = קנייה, מעל 80 = מכירה. טוב לזיהוי נקודות מפנה בשוק שנע הצידה.',
    run: (c, I) => c.map((_, i) => {
      const { k, d } = I.stoch;
      if (i < 1 || k[i] === null || d[i] === null) return 0;
      if (crossUp(k, d, i) && k[i - 1] < 20) return 1;
      if (crossDown(k, d, i) && k[i - 1] > 80) return -1;
      return 0;
    }),
  },
  {
    id: 'supertrend', name: 'סופרטרנד', family: 'מגמה',
    how: 'קו עוקב מגמה המבוסס על התנודתיות (ATR 10 × 3). כשהמחיר חוצה אותו המגמה מתהפכת.',
    run: (c, I) => c.map((_, i) => {
      const d = I.st.dir;
      if (i < 1 || d[i - 1] === null || d[i] === null || d[i] === d[i - 1]) return 0;
      return d[i];
    }),
  },
  {
    id: 'donchian', name: 'פריצת ערוץ דונצ׳יאן', family: 'פריצה',
    how: 'סגירה מעל השיא של 20 הנרות האחרונים = קנייה, מתחת לשפל = מכירה. שיטת "הצבים" המפורסמת.',
    run: (c, I) => c.map((k, i) => {
      const { upper, lower } = I.dc;
      if (i < 1 || upper[i] === null || upper[i - 1] === null) return 0;
      if (k.close > upper[i] && c[i - 1].close <= upper[i - 1]) return 1;
      if (k.close < lower[i] && c[i - 1].close >= lower[i - 1]) return -1;
      return 0;
    }),
  },
  {
    id: 'orb', name: 'פריצת טווח הפתיחה', family: 'פריצה',
    how: 'בודק את הטווח של 30 הדקות הראשונות בפתיחת לונדון (10:00 שעון ישראל) וניו יורק (16:30). סגירה מעל הטווח = קנייה, מתחתיו = מכירה. רק בגרפים של עד 15 דקות.',
    intradayOnly: true,
    run: (c) => {
      const out = Array(c.length).fill(0);
      const bs = barSeconds(c);
      if (bs > 900) return out;
      const SESSIONS = [7 * 3600, 13.5 * 3600]; // לונדון וניו יורק, UTC
      const ranges = new Map();
      for (let i = 0; i < c.length; i++) {
        const t = c[i].time, day = t - (t % 86400);
        for (const s of SESSIONS) {
          const start = day + s;
          if (t < start || t >= start + 4 * 3600) continue;
          let r = ranges.get(start);
          if (!r) { r = { hi: -Infinity, lo: Infinity, fired: t !== start }; ranges.set(start, r); } // טווח חלקי = מדלגים
          if (t + bs <= start + 1800) { r.hi = Math.max(r.hi, c[i].high); r.lo = Math.min(r.lo, c[i].low); continue; }
          if (r.fired) continue;
          if (c[i].close > r.hi) { out[i] = 1; r.fired = true; }
          else if (c[i].close < r.lo) { out[i] = -1; r.fired = true; }
        }
      }
      return out;
    },
  },
  {
    id: 'engulf', name: 'נר בולע (Engulfing)', family: 'תבנית נרות',
    how: 'נר שגופו "בולע" לגמרי את הנר הקודם בכיוון ההפוך, אחרי ירידה (RSI מתחת ל-45) = היפוך לעלייה, ואחרי עלייה (RSI מעל 55) = היפוך לירידה.',
    run: (c, I) => c.map((k, i) => {
      if (i < 1 || I.rsi[i - 1] === null) return 0;
      const p = c[i - 1];
      const body = Math.abs(k.close - k.open);
      if (I.atr[i] !== null && body < I.atr[i] * 0.3) return 0;
      if (p.close < p.open && k.close > k.open && k.open <= p.close && k.close >= p.open && I.rsi[i - 1] < 45) return 1;
      if (p.close > p.open && k.close < k.open && k.open >= p.close && k.close <= p.open && I.rsi[i - 1] > 55) return -1;
      return 0;
    }),
  },
  {
    id: 'pivot', name: 'נקודות פיבוט', family: 'תמיכה והתנגדות',
    how: 'רמות תמיכה (S1) והתנגדות (R1) שמחושבות מהיום הקודם. נגיעה ב-S1 וסגירה מעליה = קנייה, נגיעה ב-R1 וסגירה מתחתיה = מכירה.',
    run: (c, I) => c.map((k, i) => {
      const pv = I.pivots[i];
      if (!pv || i < 1) return 0;
      if (k.low <= pv.s1 && k.close > pv.s1 && c[i - 1].low > pv.s1) return 1;
      if (k.high >= pv.r1 && k.close < pv.r1 && c[i - 1].high < pv.r1) return -1;
      return 0;
    }),
  },
];

/* בדיקה לאחור: כניסה בפתיחת הנר הבא, סטופ 1.5×ATR, יעד 2×ATR, יציאה באיתות הפוך או אחרי 30 נרות */
function backtest(c, signals, atrArr, opt = {}) {
  const SL = opt.sl ?? 1.5, TP = opt.tp ?? 2, MAX = opt.maxBars ?? 30;
  const trades = [];
  let i = 0;
  while (i < c.length - 1) {
    const dir = signals[i];
    if (!dir || atrArr[i] === null) { i++; continue; }
    const entry = c[i + 1].open, a = atrArr[i];
    const sl = entry - dir * SL * a, tp = entry + dir * TP * a;
    let exit = null, j = i + 1, reason = '';
    for (; j < c.length; j++) {
      const k = c[j];
      const hitSL = dir === 1 ? k.low <= sl : k.high >= sl;
      const hitTP = dir === 1 ? k.high >= tp : k.low <= tp;
      if (hitSL) { exit = sl; reason = 'סטופ'; break; } // הנחה שמרנית: הסטופ קודם
      if (hitTP) { exit = tp; reason = 'יעד'; break; }
      if (j > i + 1 && signals[j] === -dir) { exit = k.close; reason = 'איתות הפוך'; break; }
      if (j - i >= MAX) { exit = k.close; reason = 'זמן'; break; }
    }
    if (exit === null) break; // עסקה עדיין פתוחה
    const pnl = (exit - entry) * dir;
    trades.push({ entryTime: c[i + 1].time, exitTime: c[j].time, dir, entry, exit, pnl, r: pnl / (SL * a), reason });
    i = j;
  }
  const wins = trades.filter(t => t.pnl > 0);
  const grossW = wins.reduce((s, t) => s + t.pnl, 0);
  const grossL = -trades.filter(t => t.pnl <= 0).reduce((s, t) => s + t.pnl, 0);
  return {
    trades,
    count: trades.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    pf: grossL ? grossW / grossL : (grossW ? Infinity : 0),
    net: grossW - grossL,
    avgR: trades.length ? trades.reduce((s, t) => s + t.r, 0) / trades.length : 0,
  };
}

/* ניתוח מלא: איתותים, בדיקה לאחור, מצב נוכחי ותחזית משוקללת */
function analyze(c, enabledIds, opt = {}) {
  const I = computeIndicators(c);
  const LOOK = opt.lookback ?? 20;
  const last = c.length - 1;
  const results = STRATEGIES.map(s => {
    const signals = s.run(c, I);
    const bt = backtest(c, signals, I.atr, opt);
    let lastIdx = -1;
    for (let i = last; i >= 0; i--) if (signals[i]) { lastIdx = i; break; }
    const ago = lastIdx < 0 ? Infinity : last - lastIdx;
    const dir = lastIdx < 0 ? 0 : signals[lastIdx];
    const a = lastIdx >= 0 ? I.atr[lastIdx] : null;
    const price = lastIdx >= 0 ? c[lastIdx].close : null;
    const plan = a ? { entry: price, sl: price - dir * (opt.sl ?? 1.5) * a, tp: price + dir * (opt.tp ?? 2) * a } : null;
    const active = ago <= LOOK ? dir : 0;
    const enabled = enabledIds.includes(s.id);
    const unavailable = s.intradayOnly && barSeconds(c) > 900;
    return { strategy: s, signals, bt, lastIdx, ago, dir, active, plan, enabled, unavailable, time: lastIdx >= 0 ? c[lastIdx].time : null };
  });
  let num = 0, den = 0;
  for (const r of results) {
    if (!r.enabled || r.unavailable) continue;
    // שיטות שהצליחו יותר בבדיקה לאחור מקבלות משקל גבוה יותר
    const w = r.bt.count >= 8 ? Math.min(2, Math.max(0.5, isFinite(r.bt.pf) ? r.bt.pf : 2)) : 1;
    const decay = r.active ? Math.max(0, 1 - r.ago / (LOOK + 1)) : 0;
    num += w * r.active * decay;
    den += w;
  }
  const score = den ? num / den : 0;
  return { I, results, score };
}

function scoreLabel(score) {
  if (score >= 0.35) return { text: 'קנייה חזקה', cls: 'buy strong' };
  if (score >= 0.12) return { text: 'נטייה לקנייה', cls: 'buy' };
  if (score <= -0.35) return { text: 'מכירה חזקה', cls: 'sell strong' };
  if (score <= -0.12) return { text: 'נטייה למכירה', cls: 'sell' };
  return { text: 'ניטרלי — אין כיוון ברור', cls: 'neutral' };
}

if (typeof module !== 'undefined') module.exports = { STRATEGIES, analyze, backtest, scoreLabel };
