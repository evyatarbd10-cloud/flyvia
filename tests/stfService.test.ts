import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'stf-'));
process.env.SUPABASE_URL = '';
process.env.STF_NEWS_URL = 'off';
process.env.STF_MODE = 'enforce'; // בדיקות האכיפה (במצב מעקב אין עצירה)
const { analyze } = await import('../shared/analysis');
const { SmartFilter } = await import('../server/stf');
const { synth } = await import('./helpers');

/** שוק מדומה מינימלי: רק מה ש-SmartFilter קורא */
function fakeHub(cs: any[]) {
  return { candles: { '15m': cs } as any, analyses: {} as any, tick: { time: 0, bid: 1, ask: 1.2, mid: 1.1 },
    status: () => ({ connected: true, marketOpen: true, lastCandleUpdate: Date.now() / 1000, quotes: true }) } as any;
}

/** מגמה עולה נקייה (בלי פריצות שווא / דשדוש) ומועמד LONG עם רמות סבירות — כדי שהבדיקות לא יהיו תלויות במזל */
function trend(n: number, sec = 900) {
  const out: any[] = []; let p = 2000, t = 1_790_000_000 - (1_790_000_000 % sec);
  for (let i = 0; i < n; i++) { const o = p; p += 0.3 + Math.sin(i / 3) * 1.2; out.push({ time: t, open: o, high: Math.max(o, p) + 0.6, low: Math.min(o, p) - 0.6, close: p, volume: 1, complete: true }); t += sec; }
  return out;
}
const NEWS = () => [{ time: Date.now() / 1000 + 300, title: 'CPI', impact: 'high' as const, currency: 'USD' }];
function mkFor(A: any) {
  return (h: any) => {
    const P = A.price, risk = 3 * A.atr;
    return { rank: 50, f: { horizon: h, tf: '15m', htf: '1h', time: A.time, createdAt: A.time, price: P, score: 0.7, quality: 85,
      factors: [{ key: 'f.structure', weight: 2, score: 1 }, { key: 'f.ema', weight: 1.5, score: 1 }, { key: 'f.htf', weight: 2, score: 1 }, { key: 'f.macd', weight: 1, score: 1 }],
      direction: 'LONG', entry: [P - 0.1, P], sl: P - risk, tp: P + 2.5 * risk, tps: [P + risk, P + 2.5 * risk, P + 4 * risk], rr: 2.5, waitReasons: [], alternative: null, invalidation: [] } } as any;
  };
}
async function setup() {
  const cs = trend(1200), hs = trend(600, 3600);
  const A0 = analyze(cs, '15m')!, H = analyze(hs, '1h')!;
  // מנטרלים מדדים שתלויים בצורת הנרות הסינתטיים (פריצות / RSI / מרחק מהממוצע)
  const A = { ...A0, state: 'bullish', breakouts: [], structure: [], rsi: 60, ema: { ...A0.ema, e20: A0.price } } as any;
  const hub = fakeHub(cs); hub.tick = { time: 0, bid: 1, ask: 1.05, mid: 1.02 };
  const sf = new SmartFilter(hub);
  await sf.init();
  sf.news.ok = true; sf.news.events = NEWS();
  const r = sf.onBar('15m', A, H, false, mkFor(A));
  assert.equal(r, null);
  const l = sf.last.get('15m')!;
  assert.deepEqual(l.fails, [], 'אין פסילה: ' + l.fails.join(','));
  assert.deepEqual(l.waits, ['news']);
  return { sf, cs, A, H, mk: mkFor(A) };
}

test('STF שירות: חדשות → WAITING; אחרי שהחדשות עוברות ונר חדש — מאושר; לא נפתח כשיש עסקה פתוחה', async () => {
  const { sf, cs, A, H, mk } = await setup();
  assert.ok(sf.waiting.get('15m')!.rec.waits.includes('news'));
  sf.news.events = [];
  const k = cs.at(-1)!; cs.push({ ...k, time: k.time + 900 }); // נר חדש נסגר
  const A2 = { ...A, time: A.time + 900 };
  const r = sf.onBar('15m', A2, H, false, mk);
  assert.ok(r, 'אושר אחרי שהאישור החסר הגיע');
  assert.equal(r!.rec.decision, 'APPROVED'); assert.equal(r!.rec.waitedBars, 1); assert.equal(sf.waiting.has('15m'), false);
  assert.ok(r!.rec.score >= sf.active().params.threshold);
  // עסקה פתוחה בטווח — אין הערכה חדשה ואין המתנה
  sf.news.events = NEWS();
  assert.equal(sf.onBar('15m', { ...A, time: A.time + 1800 }, H, true, mk), null);
  assert.equal(sf.waiting.has('15m'), false);
});

test('STF שירות: המתנה ארוכה מדי → EXPIRED ונשמרת כעסקה וירטואלית', async () => {
  const { sf, A, H, mk } = await setup();
  const max = sf.active().params.maxWaitBars;
  let i = 1;
  for (; i <= max + 1 && sf.waiting.has('15m'); i++) sf.onBar('15m', { ...A, time: A.time + 900 * i }, H, false, mk);
  assert.equal(sf.waiting.has('15m'), false);
  assert.equal(i - 1, max, 'פג אחרי maxWaitBars נרות');
  const exp = sf.recs.filter(r => r.decision === 'EXPIRED');
  assert.equal(exp.length, 1); assert.equal(exp[0].why, 'timeout'); assert.equal(exp[0].shadow, true);
});

test('STF שירות: עסקה וירטואלית נבדקת מול המחיר (אחרי עלויות) ומקבלת ביקורת', async () => {
  const { sf, A, H, mk } = await setup();
  // מכריחים פסילה: עצירת מסחר
  sf.halt = { active: true, reason: 'degraded', since: 0, until: null };
  sf.waiting.clear();
  sf.onBar('1h' as any, A, H, false, mk);
  const sh = sf.recs.filter(r => r.shadow && !sf.shadowOut.has(r.id));
  assert.equal(sh.length, 1);
  assert.ok(sh[0].fails.includes('halt'));
  const rec = sh[0];
  // מסלול: נר שפוגע בסטופ
  sf.path = () => [{ time: rec.at + 60, open: rec.price, high: rec.price + 0.01, low: rec.price - 0.01, close: rec.price, volume: 1, complete: true },
    { time: rec.at + 120, open: rec.price, high: Math.max(rec.sl, rec.price) + 5, low: Math.min(rec.sl, rec.price) - 5, close: rec.sl, volume: 1, complete: true }];
  sf.evaluateShadows();
  const out = sf.shadowOut.get(rec.id);
  assert.ok(out);
  assert.ok(out!.netR < out!.pnlR, 'העלויות מורידות מהתוצאה');
  assert.equal(sf.reviews.get(rec.id)?.verdict, 'filterRight');
});

test('STF שירות: רצף הפסדים עוצר את המסחר; כל איתות נפסל; חזרה ידנית', async () => {
  const cs = synth(1200, 900, 5);
  const sf = new SmartFilter(fakeHub(cs));
  await sf.init();
  const now = Date.now() / 1000;
  sf.trades = () => Array.from({ length: 5 }, (_, i) => ({ f: { id: 'f' + i, horizon: '15m', price: 100, sl: 99, direction: 'LONG' } as any, o: { id: 'o' + i, forecastId: 'f' + i, result: 'sl', exitPrice: 99, exitTime: now - 600 + i, pnlR: -1 } as any }));
  sf.checkHalt();
  assert.equal(sf.halt.active, true);
  assert.ok(sf.halt.reason === 'dailyLoss' || sf.halt.reason === 'consecutive');
  const A = analyze(cs, '15m')!, H = analyze(synth(600, 3600, 6), '1h')!;
  assert.equal(sf.onBar('15m', A, H, false), null);
  const last = sf.last.get('15m');
  if (last) assert.ok(last.fails.includes('halt'));
  assert.equal(sf.resume(), true);
  assert.equal(sf.halt.active, false);
});
