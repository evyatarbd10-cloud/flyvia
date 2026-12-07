/* GOLD AI — מנוע הניתוח הטכני.
   הכול אלגוריתמי ודטרמיניסטי. שיא/שפל (swing) נחשב מאושר רק אחרי R נרות מימינו,
   ושבירת מבנה נבדקת רק מול שיאים/שפלים שכבר אושרו באותו רגע — כך אין שימוש במידע עתידי. */
import type { Analysis, Breakout, Candle, Dir, Fib, Level, MarketState, Msg, Pattern, StructureEvent, Swing, TF, Zone } from './types';
import { atr, ema, last, macd, rsi } from './indicators';

const R = 3; // נרות אישור לכל צד של שיא/שפל

export function findSwings(c: Candle[], r = R): Swing[] {
  const out: Swing[] = [];
  for (let i = r; i < c.length - r; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - r; j <= i + r; j++) {
      if (j === i) continue;
      if (j < i ? c[j].high > c[i].high : c[j].high >= c[i].high) isHigh = false;
      if (j < i ? c[j].low < c[i].low : c[j].low <= c[i].low) isLow = false;
    }
    if (isHigh) out.push({ idx: i, time: c[i].time, price: c[i].high, type: 'high' });
    if (isLow) out.push({ idx: i, time: c[i].time, price: c[i].low, type: 'low' });
  }
  return out;
}

export function marketStructure(c: Candle[], swings: Swing[]): { events: StructureEvent[]; trend: Dir | 0 } {
  const byConfirm = new Map<number, Swing[]>();
  for (const s of swings) { const k = s.idx + R; byConfirm.set(k, [...(byConfirm.get(k) || []), s]); }
  let trend: Dir | 0 = 0, hi: Swing | null = null, lo: Swing | null = null, hiBroken = false, loBroken = false;
  const events: StructureEvent[] = [];
  for (let i = 0; i < c.length; i++) {
    for (const s of byConfirm.get(i) || []) {
      if (s.type === 'high') { hi = s; hiBroken = false; } else { lo = s; loBroken = false; }
    }
    if (hi && !hiBroken && c[i].close > hi.price) {
      events.push({ type: trend === -1 ? 'CHoCH' : 'BOS', dir: 1, idx: i, time: c[i].time, level: hi.price, swingIdx: hi.idx });
      trend = 1; hiBroken = true;
    }
    if (lo && !loBroken && c[i].close < lo.price) {
      events.push({ type: trend === 1 ? 'CHoCH' : 'BOS', dir: -1, idx: i, time: c[i].time, level: lo.price, swingIdx: lo.idx });
      trend = -1; loBroken = true;
    }
  }
  return { events, trend };
}

/* Fair Value Gap: פער בין נר 1 לנר 3 שהנר האמצעי לא "מילא". נשמרים רק פערים שלא התמלאו לגמרי */
export function fairValueGaps(c: Candle[], a: (number | null)[]): Zone[] {
  const zones: Zone[] = [];
  const from = Math.max(2, c.length - 250);
  for (let i = from; i < c.length; i++) {
    const min = (a[i] ?? 0) * 0.15;
    let z: Zone | null = null;
    if (c[i].low > c[i - 2].high && c[i].low - c[i - 2].high >= min)
      z = { id: `fvg-${c[i - 1].time}`, type: 'fvg', dir: 1, top: c[i].low, bottom: c[i - 2].high, startIdx: i - 1, startTime: c[i - 1].time, state: 'fresh', label: 'FVG' };
    else if (c[i].high < c[i - 2].low && c[i - 2].low - c[i].high >= min)
      z = { id: `fvg-${c[i - 1].time}`, type: 'fvg', dir: -1, top: c[i - 2].low, bottom: c[i].high, startIdx: i - 1, startTime: c[i - 1].time, state: 'fresh', label: 'FVG' };
    if (!z) continue;
    let filled = false;
    for (let j = i + 1; j < c.length; j++) {
      if (z.dir === 1) { if (c[j].low <= z.bottom) { filled = true; break; } if (c[j].low < z.top) z.state = 'mitigated'; }
      else { if (c[j].high >= z.top) { filled = true; break; } if (c[j].high > z.bottom) z.state = 'mitigated'; }
    }
    if (!filled) zones.push(z);
  }
  return [...zones.filter(z => z.dir === 1).slice(-5), ...zones.filter(z => z.dir === -1).slice(-5)];
}

/* Order Block: הנר ההפוך האחרון לפני התנועה החדה ששברה את המבנה */
export function orderBlocks(c: Candle[], events: StructureEvent[]): Zone[] {
  const out: Zone[] = [];
  for (const e of events.filter(e => e.idx > c.length - 300)) {
    let ext = e.swingIdx;
    for (let j = e.swingIdx; j <= e.idx; j++) if (e.dir === 1 ? c[j].low < c[ext].low : c[j].high > c[ext].high) ext = j;
    let ob = -1;
    for (let j = ext; j >= Math.max(0, ext - 10); j--) if (e.dir === 1 ? c[j].close < c[j].open : c[j].close > c[j].open) { ob = j; break; }
    if (ob < 0) continue;
    const z: Zone = { id: `ob-${c[ob].time}`, type: 'ob', dir: e.dir, top: c[ob].high, bottom: c[ob].low, startIdx: ob, startTime: c[ob].time, state: 'fresh', label: 'OB' };
    let valid = true;
    for (let j = e.idx + 1; j < c.length; j++) {
      if (z.dir === 1) { if (c[j].close < z.bottom) { valid = false; break; } if (c[j].low <= z.top) z.state = 'mitigated'; }
      else { if (c[j].close > z.top) { valid = false; break; } if (c[j].high >= z.bottom) z.state = 'mitigated'; }
    }
    if (valid && !out.some(o => o.id === z.id)) out.push(z);
  }
  return [...out.filter(z => z.dir === 1).slice(-3), ...out.filter(z => z.dir === -1).slice(-3)];
}

/* אזורי נזילות: שיאים/שפלים שווים (שם יושבים סטופים) + שיא/שפל של היום הקודם */
export function liquidityZones(c: Candle[], swings: Swing[], atrNow: number, tf: TF): Zone[] {
  const out: Zone[] = [];
  const recent = swings.filter(s => s.idx > c.length - 150);
  const tol = atrNow * 0.12;
  for (const type of ['high', 'low'] as const) {
    const pts = recent.filter(s => s.type === type);
    const used = new Set<number>();
    for (let i = pts.length - 1; i >= 0; i--) {
      if (used.has(i)) continue;
      const group = [pts[i]];
      for (let j = i - 1; j >= 0; j--) if (!used.has(j) && Math.abs(pts[j].price - pts[i].price) <= tol) { group.push(pts[j]); used.add(j); }
      if (group.length < 2) continue;
      used.add(i);
      const hi = Math.max(...group.map(g => g.price)), lo = Math.min(...group.map(g => g.price));
      const dir: Dir = type === 'high' ? -1 : 1;
      const first = Math.min(...group.map(g => g.idx)), lastIdx = Math.max(...group.map(g => g.idx));
      const z: Zone = { id: `liq-${type}-${c[first].time}`, type: 'liquidity', dir, top: hi + tol / 2, bottom: lo - tol / 2, startIdx: first, startTime: c[first].time, state: 'fresh', label: type === 'high' ? 'EQH' : 'EQL' };
      for (let j = lastIdx + 1; j < c.length; j++) {
        if (type === 'high' && c[j].high > z.top) { z.state = 'swept'; break; }
        if (type === 'low' && c[j].low < z.bottom) { z.state = 'swept'; break; }
      }
      out.push(z);
    }
  }
  if (tf !== '1d' && tf !== '4h') {
    const today = Math.floor(last(c).time / 86400);
    const prevDays = c.map(k => Math.floor(k.time / 86400)).filter(d => d < today);
    const prevDay = prevDays.length ? Math.max(...prevDays) : null;
    const pd = c.filter(k => Math.floor(k.time / 86400) === prevDay);
    if (pd.length) {
      const pdh = Math.max(...pd.map(k => k.high)), pdl = Math.min(...pd.map(k => k.low));
      const t = pd[0].time, idx = c.indexOf(pd[0]);
      const after = c.filter(k => k.time > last(pd).time);
      out.push({ id: `pdh-${t}`, type: 'liquidity', dir: -1, top: pdh + tol / 2, bottom: pdh - tol / 2, startIdx: idx, startTime: t, state: after.some(k => k.high > pdh) ? 'swept' : 'fresh', label: 'PDH' });
      out.push({ id: `pdl-${t}`, type: 'liquidity', dir: 1, top: pdl + tol / 2, bottom: pdl - tol / 2, startIdx: idx, startTime: t, state: after.some(k => k.low < pdl) ? 'swept' : 'fresh', label: 'PDL' });
    }
  }
  return out;
}

/* תמיכה/התנגדות: אשכולות של שיאים ושפלים קרובים במחיר */
export function supportResistance(c: Candle[], swings: Swing[], atrNow: number): Level[] {
  const price = last(c).close;
  const pts = swings.filter(s => s.idx > c.length - 300).sort((a, b) => a.price - b.price);
  const tol = atrNow * 0.4;
  const groups: Swing[][] = [];
  for (const s of pts) {
    const g = groups[groups.length - 1];
    if (g && s.price - g[g.length - 1].price <= tol) g.push(s); else groups.push([s]);
  }
  const recentCut = c.length - 60;
  const levels: Level[] = groups
    .filter(g => g.length >= 2 || g.some(s => s.idx > recentCut))
    .map(g => {
      const p = g.reduce((a, s) => a + s.price, 0) / g.length;
      return { price: p, kind: p > price ? 'resistance' : 'support', touches: g.length, lastIdx: Math.max(...g.map(s => s.idx)) } as Level;
    });
  const res = levels.filter(l => l.kind === 'resistance').sort((a, b) => a.price - b.price).slice(0, 3);
  const sup = levels.filter(l => l.kind === 'support').sort((a, b) => b.price - a.price).slice(0, 3);
  return [...res, ...sup];
}

export function fibonacci(c: Candle[], swings: Swing[], atrNow: number): Fib | null {
  const confirmed = swings.filter(s => s.idx + R < c.length);
  for (let i = confirmed.length - 1; i > 0; i--) {
    const b = confirmed[i];
    for (let j = i - 1; j >= 0; j--) {
      const a = confirmed[j];
      if (a.type === b.type) continue;
      if (Math.abs(b.price - a.price) < atrNow * 3) continue;
      const dir: Dir = b.type === 'high' ? 1 : -1; // תנועה אחרונה למעלה או למטה
      const hi = Math.max(a.price, b.price), lo = Math.min(a.price, b.price);
      const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map(r => ({ r, price: dir === 1 ? hi - r * (hi - lo) : lo + r * (hi - lo) }));
      return { from: a.price, to: b.price, dir, fromTime: a.time, toTime: b.time, levels };
    }
  }
  return null;
}

export function candlePatterns(c: Candle[], e20: (number | null)[], a: (number | null)[]): Pattern[] {
  const out: Pattern[] = [];
  for (let i = Math.max(2, c.length - 6); i < c.length; i++) {
    const k = c[i], p = c[i - 1], pp = c[i - 2];
    const body = Math.abs(k.close - k.open), range = k.high - k.low || 1e-9;
    const upper = k.high - Math.max(k.open, k.close), lower = Math.min(k.open, k.close) - k.low;
    const down = e20[i] !== null && k.close < (e20[i] as number), up = e20[i] !== null && k.close > (e20[i] as number);
    const atrI = a[i] ?? range;
    const push = (dir: Dir | 0, name: string) => out.push({ idx: i, time: k.time, dir, name });
    if (p.close < p.open && k.close > k.open && k.open <= p.close && k.close >= p.open && body > atrI * 0.3) push(1, 'bullish_engulfing');
    else if (p.close > p.open && k.close < k.open && k.open >= p.close && k.close <= p.open && body > atrI * 0.3) push(-1, 'bearish_engulfing');
    else if (lower >= 2 * body && upper <= 0.25 * range && range > atrI * 0.5) push(down ? 1 : -1, down ? 'hammer' : 'hanging_man');
    else if (upper >= 2 * body && lower <= 0.25 * range && range > atrI * 0.5) push(up ? -1 : 1, up ? 'shooting_star' : 'inverted_hammer');
    else if (body <= 0.1 * range && range > atrI * 0.3) push(0, 'doji');
    else if (k.high < p.high && k.low > p.low) push(0, 'inside_bar');
    // שלושה נרות
    const ppBody = Math.abs(pp.close - pp.open), pBody = Math.abs(p.close - p.open);
    if (pp.close < pp.open && pBody < ppBody * 0.4 && k.close > k.open && k.close > (pp.open + pp.close) / 2 && ppBody > atrI * 0.5) push(1, 'morning_star');
    if (pp.close > pp.open && pBody < ppBody * 0.4 && k.close < k.open && k.close < (pp.open + pp.close) / 2 && ppBody > atrI * 0.5) push(-1, 'evening_star');
  }
  return out;
}

export function breakouts(c: Candle[], levels: Level[], a: (number | null)[]): Breakout[] {
  const out: Breakout[] = [];
  for (let i = Math.max(1, c.length - 5); i < c.length; i++) {
    const k = c[i], p = c[i - 1];
    const body = Math.abs(k.close - k.open), range = k.high - k.low || 1e-9;
    const strong = body >= range * 0.5 && range >= (a[i] ?? 0) * 0.8;
    for (const l of levels) {
      const L = l.price;
      if (p.close <= L && k.close > L) out.push({ idx: i, time: k.time, dir: 1, level: L, kind: strong ? 'breakout' : 'false' });
      else if (p.close >= L && k.close < L) out.push({ idx: i, time: k.time, dir: -1, level: L, kind: strong ? 'breakout' : 'false' });
      else if (k.high > L && k.close < L && p.close < L) out.push({ idx: i, time: k.time, dir: -1, level: L, kind: 'false' });
      else if (k.low < L && k.close > L && p.close > L) out.push({ idx: i, time: k.time, dir: 1, level: L, kind: 'false' });
    }
  }
  return out;
}

export function analyze(candles: Candle[], tf: TF): Analysis | null {
  const c = candles.filter(k => k.complete);
  if (c.length < 60) return null;
  const closes = c.map(k => k.close);
  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200);
  const a = atr(c, 14), r = rsi(closes, 14), m = macd(closes);
  const n = c.length - 1;
  const atrNow = a[n] as number, price = closes[n];
  const swings = findSwings(c);
  const { events, trend } = marketStructure(c, swings);

  // מצב שוק
  const slope = e20[n - 10] != null ? ((e20[n] as number) - (e20[n - 10] as number)) / atrNow : 0;
  const reasons: Msg[] = [];
  let bull = 0, bear = 0;
  const e50n = e50[n] as number, e200n = e200[n];
  if (price > e50n) { bull++; reasons.push({ key: 'st.priceAboveE50' }); } else { bear++; reasons.push({ key: 'st.priceBelowE50' }); }
  if (e200n !== null) {
    if (e50n > e200n) { bull++; reasons.push({ key: 'st.e50AboveE200' }); } else { bear++; reasons.push({ key: 'st.e50BelowE200' }); }
  }
  if (trend === 1) { bull++; reasons.push({ key: 'st.structUp' }); } else if (trend === -1) { bear++; reasons.push({ key: 'st.structDown' }); }
  if (slope > 0.3) { bull++; reasons.push({ key: 'st.slopeUp', p: { v: slope.toFixed(2) } }); }
  else if (slope < -0.3) { bear++; reasons.push({ key: 'st.slopeDown', p: { v: slope.toFixed(2) } }); }
  else reasons.push({ key: 'st.slopeFlat', p: { v: slope.toFixed(2) } });
  const state: MarketState = bull >= 3 && bull > bear ? 'bullish' : bear >= 3 && bear > bull ? 'bearish' : 'range';

  const levels = supportResistance(c, swings, atrNow);
  const day = Math.floor(c[n].time / 86400);
  const todays = candles.filter(k => Math.floor(k.time / 86400) === day);

  return {
    tf,
    time: c[n].time,
    price,
    atr: atrNow,
    rsi: r[n] as number,
    macd: { line: m.line[n] as number, signal: m.signal[n] as number, hist: m.hist[n] as number, histPrev: m.hist[n - 1] as number },
    ema: { e20: e20[n] as number, e50: e50n, e200: e200n },
    series: { ema20: e20, ema50: e50, ema200: e200, times: c.map(k => k.time) },
    state,
    stateReasons: reasons,
    trend,
    swings: swings.filter(s => s.idx > c.length - 200),
    structure: events.filter(e => e.idx > c.length - 200),
    levels,
    zones: [...fairValueGaps(c, a), ...orderBlocks(c, events), ...liquidityZones(c, swings, atrNow, tf)],
    patterns: candlePatterns(c, e20, a),
    breakouts: breakouts(c, levels, a),
    fib: fibonacci(c, swings, atrNow),
    dayHigh: Math.max(...todays.map(k => k.high)),
    dayLow: Math.min(...todays.map(k => k.low)),
  };
}
