import { test } from 'node:test';
import assert from 'node:assert/strict';
import { independentSignals, report, methodOf } from '../shared/report';
import type { ForecastOutcome, StoredForecast } from '../shared/types';

const F = (id: string, t: number, dir: 'LONG' | 'SHORT' | 'WAIT', factors: [string, number][] = [], h: any = '1h'): StoredForecast => ({
  id, horizon: h, tf: '1h', htf: '4h', time: t, createdAt: t, price: 100, direction: dir, score: 0.5, quality: 70,
  entry: [99.5, 100.5], sl: dir === 'LONG' ? 98 : 102, tp: dir === 'LONG' ? 104 : 96, rr: 2,
  factors: factors.map(([key, score]) => ({ key, score, weight: 1 })), waitReasons: [], alternative: null, invalidation: [],
} as any);
const O = (fid: string, result: ForecastOutcome['result'], exitTime: number, exitPrice: number, pnlR: number): ForecastOutcome => ({ id: 'o' + fid, forecastId: fid, result, exitTime, exitPrice, pnlR });

test('איתות שנוצר בזמן שהקודם פתוח באותו טווח — לא נספר', () => {
  const h = [F('a', 1000, 'LONG'), F('b', 1100, 'LONG'), F('c', 1200, 'WAIT'), F('d', 5000, 'SHORT'), F('e', 1150, 'LONG', [], '5m')];
  const o = new Map([['a', O('a', 'tp', 3000, 104, 2)], ['d', O('d', 'sl', 6000, 102, -1)]]);
  const s = independentSignals(h, id => o.get(id));
  assert.deepEqual(s.map(x => x.id), ['a', 'e', 'd']); // b חופף ל-a; c הוא WAIT
});

test('איתות שבוטל בגלל החלפת מקור — לא נספר', () => {
  const o = new Map([['a', O('a', 'void', 1100, 0, 0)]]);
  assert.equal(independentSignals([F('a', 1000, 'LONG')], id => o.get(id)).length, 0);
});

test('סיכום: רווח/הפסד, R, ושיטות שתמכו או התנגדו', () => {
  const h = [
    F('w', 1000, 'LONG', [['f.ema', 1], ['f.rsi', -0.5]]),     // יעד +2R, +4$
    F('l', 5000, 'SHORT', [['f.ema', 1], ['f.locSupply', -1]]), // סטופ -1R, -2$ ; EMA נגד, אזור היצע בעד
    F('x', 9000, 'LONG', [], '4h'),                             // פתוח
  ];
  const o = new Map([['w', O('w', 'tp', 2000, 104, 2)], ['l', O('l', 'sl', 6000, 102, -1)]]);
  const r = report(independentSignals(h, id => o.get(id)), 0, 99999);
  assert.equal(r.total.n, 3); assert.equal(r.open, 1);
  assert.equal(r.total.wins, 1); assert.equal(r.total.losses, 1);
  assert.equal(r.total.r, 1); assert.equal(r.total.pts, 2);
  assert.equal(r.total.winRate, 0.5); // יעד 1 מתוך (1 יעד + 1 סטופ)
  assert.deepEqual(r.curve.map(p => p.r), [2, 1]);
  assert.equal(r.maxDrawdownR, 1);
  const ema = r.methods.find(m => m.key === 'ema')!;
  assert.equal(ema.support.n, 1); assert.equal(ema.support.r, 2);
  assert.equal(ema.against.n, 1); assert.equal(ema.against.r, -1);
  const loc = r.methods.find(m => m.key === 'location')!;
  assert.equal(loc.support.n, 1); assert.equal(loc.support.r, -1);
  assert.equal(r.best!.id, 'w'); assert.equal(r.worst!.id, 'l');
});

test('מיפוי מפתחות לשיטות', () => {
  assert.equal(methodOf('f.rsiOB'), 'rsi'); assert.equal(methodOf('f.locDemand'), 'location');
  assert.equal(methodOf('f.falseBreak'), 'breakout'); assert.equal(methodOf('f.noPattern'), 'pattern');
});
