/* GOLD AI — אינדיקטורים. חישוב אלגוריתמי בלבד; כל ערך באינדקס i משתמש רק בנרות 0..i (בלי מידע עתידי). */
import type { Candle } from './types';

export type Series = (number | null)[];

export function ema(values: number[], n: number): Series {
  const out: Series = Array(values.length).fill(null);
  if (values.length < n) return out;
  const k = 2 / (n + 1);
  let prev = values.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) { prev = values[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

function emaSparse(values: Series, n: number): Series {
  const start = values.findIndex(v => v !== null);
  if (start < 0) return values.map(() => null);
  return [...Array(start).fill(null), ...ema(values.slice(start) as number[], n)];
}

export function rsi(closes: number[], n = 14): Series {
  const out: Series = Array(closes.length).fill(null);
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

export function macd(closes: number[], fast = 12, slow = 26, sig = 9) {
  const f = ema(closes, fast), s = ema(closes, slow);
  const line: Series = closes.map((_, i) => (f[i] === null || s[i] === null ? null : (f[i] as number) - (s[i] as number)));
  const signal = emaSparse(line, sig);
  const hist: Series = line.map((v, i) => (v === null || signal[i] === null ? null : v - (signal[i] as number)));
  return { line, signal, hist };
}

export function atr(c: Candle[], n = 14): Series {
  const out: Series = Array(c.length).fill(null);
  let prev: number | null = null, sum = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? c[i].high - c[i].low
      : Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    if (i < n) { sum += tr; if (i === n - 1) { prev = sum / n; out[i] = prev; } continue; }
    prev = ((prev as number) * (n - 1) + tr) / n;
    out[i] = prev;
  }
  return out;
}

export const last = <T>(arr: T[]): T => arr[arr.length - 1];
