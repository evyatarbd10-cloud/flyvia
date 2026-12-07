/* GoldPulse — אינדיקטורים טכניים. כל פונקציה מחזירה מערך באורך הנרות (null כשאין מספיק נתונים). */

function sma(values, n) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function ema(values, n) {
  const out = Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((x, y) => x + y, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

/* EMA על סדרה שמתחילה ב-null (למשל MACD) */
function emaSparse(values, n) {
  const start = values.findIndex(v => v !== null);
  if (start < 0) return values.map(() => null);
  const part = ema(values.slice(start), n);
  return [...Array(start).fill(null), ...part];
}

function stdev(values, n) {
  const mean = sma(values, n);
  return values.map((_, i) => {
    if (mean[i] === null) return null;
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (values[j] - mean[i]) ** 2;
    return Math.sqrt(s / n);
  });
}

function rsi(closes, n = 14) {
  const out = Array(closes.length).fill(null);
  let gain = 0, loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= n) {
      gain += g; loss += l;
      if (i === n) { gain /= n; loss /= n; out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss); }
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

function macd(closes, fast = 12, slow = 26, sig = 9) {
  const f = ema(closes, fast), s = ema(closes, slow);
  const line = closes.map((_, i) => (f[i] === null || s[i] === null) ? null : f[i] - s[i]);
  const signal = emaSparse(line, sig);
  const hist = line.map((v, i) => (v === null || signal[i] === null) ? null : v - signal[i]);
  return { line, signal, hist };
}

function bollinger(closes, n = 20, mult = 2) {
  const mid = sma(closes, n), sd = stdev(closes, n);
  const upper = mid.map((m, i) => m === null ? null : m + mult * sd[i]);
  const lower = mid.map((m, i) => m === null ? null : m - mult * sd[i]);
  const width = mid.map((m, i) => m === null ? null : (upper[i] - lower[i]) / m);
  return { mid, upper, lower, width };
}

function atr(c, n = 14) {
  const tr = c.map((k, i) => i === 0 ? k.high - k.low
    : Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close)));
  const out = Array(c.length).fill(null);
  let prev = null;
  for (let i = 0; i < c.length; i++) {
    if (i < n - 1) continue;
    if (prev === null) { prev = tr.slice(0, n).reduce((a, b) => a + b, 0) / n; }
    else prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

/* VWAP שמתאפס בכל יום מסחר (UTC) */
function vwap(c) {
  const out = [];
  let day = null, pv = 0, vol = 0;
  for (const k of c) {
    const d = Math.floor(k.time / 86400);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    const tp = (k.high + k.low + k.close) / 3;
    const v = k.volume || 1e-9;
    pv += tp * v; vol += v;
    out.push(pv / vol);
  }
  return out;
}

function stochastic(c, n = 14, smoothK = 3, smoothD = 3) {
  const raw = c.map((_, i) => {
    if (i < n - 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, c[j].high); lo = Math.min(lo, c[j].low); }
    return hi === lo ? 50 : (c[i].close - lo) / (hi - lo) * 100;
  });
  const smooth = (arr, m) => arr.map((_, i) => {
    if (i < m - 1) return null;
    const win = arr.slice(i - m + 1, i + 1);
    return win.some(v => v === null) ? null : win.reduce((a, b) => a + b, 0) / m;
  });
  const k = smooth(raw, smoothK);
  return { k, d: smooth(k, smoothD) };
}

function supertrend(c, n = 10, mult = 3) {
  const a = atr(c, n);
  const dir = Array(c.length).fill(null), line = Array(c.length).fill(null);
  let upper = null, lower = null, d = 1;
  for (let i = 0; i < c.length; i++) {
    if (a[i] === null) continue;
    const hl2 = (c[i].high + c[i].low) / 2;
    const bu = hl2 + mult * a[i], bl = hl2 - mult * a[i];
    const pc = i > 0 ? c[i - 1].close : c[i].close;
    upper = (upper === null || bu < upper || pc > upper) ? bu : upper;
    lower = (lower === null || bl > lower || pc < lower) ? bl : lower;
    if (d === 1 && c[i].close < lower) d = -1;
    else if (d === -1 && c[i].close > upper) d = 1;
    dir[i] = d;
    line[i] = d === 1 ? lower : upper;
  }
  return { dir, line };
}

function donchian(c, n = 20) {
  const upper = Array(c.length).fill(null), lower = Array(c.length).fill(null);
  for (let i = n; i < c.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n; j < i; j++) { hi = Math.max(hi, c[j].high); lo = Math.min(lo, c[j].low); }
    upper[i] = hi; lower[i] = lo; // ערוץ של n הנרות הקודמים (בלי הנר הנוכחי)
  }
  return { upper, lower };
}

/* נקודות פיבוט קלאסיות לפי היום הקודם (UTC) */
function dailyPivots(c) {
  const out = Array(c.length).fill(null);
  let curDay = null, prev = null, agg = null;
  for (let i = 0; i < c.length; i++) {
    const d = Math.floor(c[i].time / 86400);
    if (d !== curDay) {
      if (agg) prev = agg;
      curDay = d;
      agg = { high: c[i].high, low: c[i].low, close: c[i].close };
    } else {
      agg.high = Math.max(agg.high, c[i].high); agg.low = Math.min(agg.low, c[i].low); agg.close = c[i].close;
    }
    if (prev) {
      const p = (prev.high + prev.low + prev.close) / 3;
      out[i] = { p, r1: 2 * p - prev.low, s1: 2 * p - prev.high, r2: p + (prev.high - prev.low), s2: p - (prev.high - prev.low) };
    }
  }
  return out;
}

if (typeof module !== 'undefined') module.exports = { sma, ema, rsi, macd, bollinger, atr, vwap, stochastic, supertrend, donchian, dailyPivots };
