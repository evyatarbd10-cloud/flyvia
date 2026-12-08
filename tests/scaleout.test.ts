import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleExpire, scaleStart, scaleStep } from '../shared/scaleout';

const L = () => scaleStart(1, 100, 90, [110, 120, 130]); // LONG, סיכון 10

test('3TP: סטופ לפני TP1 = הפסד מלא', () => {
  const s = L(); scaleStep(s, 105, 89);
  assert.equal(s.done, true); assert.equal(s.hits, 0); assert.equal(s.closedBy, 'sl'); assert.equal(s.realized, -10);
});

test('3TP: נר שנוגע גם בסטופ וגם ביעד — נספר סטופ', () => {
  const s = L(); scaleStep(s, 111, 89);
  assert.equal(s.hits, 0); assert.equal(s.realized, -10);
});

test('3TP: TP1 ואז חזרה לכניסה — שליש ברווח, השאר באפס', () => {
  const s = L(); scaleStep(s, 111, 101);
  assert.equal(s.hits, 1); assert.equal(s.stop, 100); assert.equal(s.done, false);
  scaleStep(s, 105, 99.5);
  assert.equal(s.done, true); assert.equal(s.closedBy, 'sl'); assert.ok(Math.abs(s.realized - 10 / 3) < 1e-9);
});

test('3TP: יעד ונגיעה בכניסה באותו נר — היתרה נסגרת בכניסה (שמרני)', () => {
  const s = L(); scaleStep(s, 111, 99);
  assert.equal(s.done, true); assert.equal(s.hits, 1); assert.ok(Math.abs(s.realized - 10 / 3) < 1e-9);
});

test('3TP: כל היעדים = 2R', () => {
  const s = L(); scaleStep(s, 121, 101); scaleStep(s, 131, 115);
  assert.equal(s.done, true); assert.equal(s.hits, 3); assert.equal(s.closedBy, 'tp'); assert.ok(Math.abs(s.realized - 20) < 1e-9);
});

test('3TP: פקיעה אחרי TP1 — היתרה במחיר הסגירה', () => {
  const s = L(); scaleStep(s, 112, 101); scaleExpire(s, 106);
  assert.equal(s.closedBy, 'time'); assert.ok(Math.abs(s.realized - (10 / 3 + (2 / 3) * 6)) < 1e-9);
});

test('3TP: SHORT', () => {
  const s = scaleStart(-1, 100, 110, [90, 80, 70]); scaleStep(s, 99, 89); scaleStep(s, 100.5, 95);
  assert.equal(s.hits, 1); assert.equal(s.done, true); assert.ok(Math.abs(s.realized - 10 / 3) < 1e-9);
});

import { isWin, ladderOf } from '../shared/report';
test('פילוח יעדים ורווח/הפסד בלי פקיעה', () => {
  const o = (result: any, pnlR: number, tpHits?: number) => ({ id: 'x', forecastId: 'y', result, exitPrice: 0, exitTime: 0, pnlR, ...(tpHits != null ? { tpHits } : {}) });
  const L = ladderOf([o('sl', -1, 0), o('tp', 0.33, 1), o('tp', 1, 2), o('tp', 2, 3), o('tp', 1.5), o('void', 0, 0)]);
  assert.deepEqual({ ...L }, { n: 4, sl: 1, trail: 0, tp1: 1, tp2: 1, tp3: 1, r: 2.33 });
  assert.equal(isWin(o('expired', 0.2) as any), true);
  assert.equal(isWin(o('expired', -0.2) as any), false);
});

test('קידום סטופ כל 3$: +3 → סטופ בכניסה, +6 → סטופ ב-+3', () => {
  const s = scaleStart(1, 100, 90, [110, 120, 130], 3);
  scaleStep(s, 103.5, 101); assert.equal(s.steps, 1); assert.equal(s.stop, 100); assert.equal(s.done, false);
  scaleStep(s, 106.2, 104); assert.equal(s.steps, 2); assert.equal(s.stop, 103);
  scaleStep(s, 105, 102.9); assert.equal(s.done, true); assert.ok(Math.abs(s.realized - 3) < 1e-9);
});
test('קידום סטופ ונגיעה בסטופ החדש באותו נר — נסגר (שמרני)', () => {
  const s = scaleStart(1, 100, 90, [110, 120, 130], 3);
  scaleStep(s, 103.2, 99.8); assert.equal(s.done, true); assert.equal(s.realized, 0);
});
test('קידום סטופ אחרי TP1 — הסטופ לא חוזר אחורה', () => {
  const s = scaleStart(-1, 100, 110, [90, 80, 70], 3);
  scaleStep(s, 100, 89); // TP1 + 3 שלבים (11$) → סטופ 94
  assert.equal(s.hits, 1); assert.equal(s.stop, 94);
});
