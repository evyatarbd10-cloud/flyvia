/* סטטיסטיקה אמיתית לבדיקת אסטרטגיות. בלי ספריות חיצוניות — נוסחאות סטנדרטיות. */

/** רווח סמך Wilson 95% לשיעור הצלחה */
export function wilson(wins: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = wins / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export const mean = (xs: ArrayLike<number>) => { let s = 0; for (let i = 0; i < xs.length; i++) s += xs[i]; return xs.length ? s / xs.length : 0; };
export function sd(xs: ArrayLike<number>) {
  if (xs.length < 2) return 0;
  const m = mean(xs); let s = 0;
  for (let i = 0; i < xs.length; i++) s += (xs[i] - m) ** 2;
  return Math.sqrt(s / (xs.length - 1));
}

/** אוטוקורלציה בפיגור 1 — האם תוצאה של עסקה תלויה בקודמת */
export function autocorr1(xs: ArrayLike<number>) {
  const n = xs.length;
  if (n < 10) return 0;
  const m = mean(xs); let num = 0, den = 0;
  for (let i = 0; i < n; i++) { den += (xs[i] - m) ** 2; if (i) num += (xs[i] - m) * (xs[i - 1] - m); }
  return den ? num / den : 0;
}
/** גודל מדגם אפקטיבי כשיש תלות בין עסקאות סמוכות (AR(1)) */
export function effectiveN(n: number, rho: number) {
  const r = Math.max(-0.9, Math.min(0.9, rho));
  return Math.max(1, Math.min(n, n * (1 - r) / (1 + r)));
}

/** פונקציית ההתפלגות של t-Student (קירוב טוב גם למדגמים קטנים) */
function tCdf(t: number, df: number) {
  const x = df / (df + t * t);
  const ib = incBeta(x, df / 2, 0.5);
  return t > 0 ? 1 - ib / 2 : ib / 2;
}
function lgamma(z: number): number {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1; let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * cf(x, a, b) / a : 1 - bt * cf(1 - x, b, a) / b;
}
function cf(x: number, a: number, b: number) {
  let c = 1, d = 1 - (a + b) * x / (a + 1); d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c; h *= d * c;
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d); c = 1 + aa / c; c = Math.abs(c) < 1e-30 ? 1e-30 : c;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 3e-12) break;
  }
  return h;
}

/** מבחן t חד-צדדי: האם התוחלת גדולה מאפס. משתמש בגודל מדגם אפקטיבי (תלות בין עסקאות) */
export function pValuePositive(xs: ArrayLike<number>, nEff = xs.length) {
  if (xs.length < 5) return 1;
  const s = sd(xs);
  if (s === 0) return mean(xs) > 0 ? 0 : 1;
  const t = mean(xs) / (s / Math.sqrt(nEff));
  return 1 - tCdf(t, Math.max(1, nEff - 1));
}

/** Benjamini–Hochberg: תיקון להשוואות מרובות. מחזיר לכל השערה האם היא מובהקת ב-FDR q */
export function benjaminiHochberg(ps: number[], q = 0.1): boolean[] {
  const idx = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  let k = -1;
  idx.forEach(([p], r) => { if (p <= ((r + 1) / ps.length) * q) k = r; });
  const out = ps.map(() => false);
  for (let r = 0; r <= k; r++) out[idx[r][1]] = true;
  return out;
}

/** מחולל מספרים אקראיים דטרמיניסטי (כדי שתוצאות יהיו ניתנות לשחזור) */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Bootstrap בבלוקים: רווח סמך 95% לתוחלת, בלי להניח התפלגות נורמלית ובלי להתעלם מתלות בין עסקאות סמוכות */
export function blockBootstrapCI(xs: ArrayLike<number>, iters = 400, seed = 7): [number, number] {
  const n = xs.length;
  if (n < 10) return [-Infinity, Infinity];
  const B = Math.max(2, Math.round(Math.sqrt(n)));
  const r = rng(seed), means: number[] = [];
  for (let it = 0; it < iters; it++) {
    let s = 0, c = 0;
    while (c < n) { const st = Math.floor(r() * n); for (let k = 0; k < B && c < n; k++, c++) s += xs[(st + k) % n]; }
    means.push(s / n);
  }
  means.sort((a, b) => a - b);
  return [means[Math.floor(iters * 0.025)], means[Math.floor(iters * 0.975)]];
}
