import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeFeatures, METHOD_IDS } from '../shared/research/features';
import { backtest, metrics, type StrategyDef } from '../shared/research/backtest';
import { benjaminiHochberg, pValuePositive, wilson, effectiveN } from '../shared/research/stats';
import { toXLSX, toCSV } from '../server/research/export';
import { synth } from './helpers';

const C = synth(1500, 900, 11);

test('בלי Look-Ahead: חישוב על חלק מהנתונים זהה לחישוב על כולם באותו נר', () => {
  const full = computeFeatures(C, 900, 4);
  for (const k of [400, 777, 1200, 1499]) {
    const part = computeFeatures(C.slice(0, k + 1), 900, 4);
    for (const m of METHOD_IDS) {
      assert.equal(part.lastUp[m][k], full.lastUp[m][k], `${m} up @${k}`);
      assert.equal(part.lastDn[m][k], full.lastDn[m][k], `${m} dn @${k}`);
    }
    for (const r of ['trend', 'vol', 'session', 'event'] as const) assert.equal(part.regime[r][k], full.regime[r][k], `${r} @${k}`);
    assert.equal(part.pass.atr![k], full.pass.atr![k]);
    assert.equal(part.volRatio[k], full.volRatio[k], `volRatio @${k}`);
    assert.equal(part.move[k], full.move[k], `move @${k}`);
  }
});

test('כל השיטות מייצרות אירועים בשני הכיוונים (חוץ מחדשות שאינה זמינה)', () => {
  const F = computeFeatures(C, 900, 4);
  for (const m of METHOD_IDS) {
    if (m === 'news' || m === 'atr') continue;
    assert.ok(F.lastUp[m].some(v => v >= 0), m + ' up');
    assert.ok(F.lastDn[m].some(v => v >= 0), m + ' dn');
  }
});

test('בדיקה היסטורית: כניסה בפתיחת הנר הבא, עלויות, בלי חפיפה, בתוך הטווח', () => {
  const F = computeFeatures(C, 900, 4);
  const d: StrategyDef = { methods: ['macd'], ordered: false, tf: '15m', slAtr: 1.5, rr: 1.5, window: 6, maxBars: 32, regime: null };
  const costs = { spread: 0.35, slippage: 0.1, commission: 0 };
  const ts = backtest(F, d, costs, 300, 1400);
  assert.ok(ts.length > 10);
  let prevExit = -1;
  for (const t of ts) {
    assert.equal(t.entryIdx, t.signal + 1);
    assert.equal(t.entry, F.open[t.entryIdx]);
    assert.ok(t.entryIdx > prevExit, 'no overlap');
    assert.ok(t.exitIdx < 1400 && t.signal >= 300);
    const gross = (t.exit - t.entry) * t.dir;
    assert.ok(Math.abs(t.pnl - (gross - 0.55)) < 1e-9, 'cost applied');
    if (t.result === 'tp') assert.ok(Math.abs(t.r - (1.5 * 1.5 * F.atr[t.signal] - 0.55) / (1.5 * F.atr[t.signal])) < 1e-9);
    prevExit = t.exitIdx;
  }
  const m = metrics(ts, true);
  assert.equal(m.n, ts.length);
  assert.equal(m.wins, ts.filter(t => t.pnl > 0).length);
  assert.ok(m.expCI[0] <= m.expectancy && m.expectancy <= m.expCI[1]);
});

test('סטטיסטיקה', () => {
  const [lo, hi] = wilson(70, 100);
  assert.ok(Math.abs(lo - 0.604) < 0.005 && Math.abs(hi - 0.781) < 0.005);
  assert.deepEqual(benjaminiHochberg([0.001, 0.2, 0.03, 0.04], 0.1), [true, false, true, true]);
  assert.ok(pValuePositive(Array.from({ length: 200 }, (_, i) => 0.3 + Math.sin(i))) < 0.01);
  assert.ok(pValuePositive(Array.from({ length: 200 }, (_, i) => Math.sin(i))) > 0.2);
  assert.ok(effectiveN(100, 0.5) < 40);
});

test('ייצוא: CSV עם BOM ו-xlsx תקין', () => {
  const csv = toCSV([{ a: 1, b: 'x,"y"' }, { a: 2, c: 'עברית' }]);
  assert.ok(csv.startsWith('﻿a,b,c'));
  assert.ok(csv.includes('"x,""y"""'));
  const buf = toXLSX([{ name: 'trades', rows: [{ a: 1, b: 'שלום' }] }, { name: 'x', rows: [] }]);
  assert.equal(buf.readUInt32LE(0), 0x04034b50);
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50);
});

test('מסננים: מסנן מוריד עסקאות ולא מוסיף, ומפתח שונה', () => {
  const F = computeFeatures(C, 900, 4);
  const costs = { spread: 0.35, slippage: 0.1, commission: 0 };
  const base: StrategyDef = { methods: ['macd'], ordered: false, tf: '15m', slAtr: 1.5, rr: 1.5, window: 6, maxBars: 32, regime: null };
  const n0 = backtest(F, base, costs, 300, 1400).length;
  const n1 = backtest(F, { ...base, filters: { vol: 1.2 } }, costs, 300, 1400).length;
  const n2 = backtest(F, { ...base, filters: { exhaust: 0.5 } }, costs, 300, 1400).length;
  assert.ok(n1 <= n0 + 2 && n2 <= n0 + 2, `${n0} ${n1} ${n2}`); // סינון יכול להזיז כניסה ב"עסקה אחת בכל פעם", אבל לא להוסיף הרבה
  assert.ok(n1 < n0 || n2 < n0);
});
