import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../shared/analysis';
import { makeForecast, makePick } from '../shared/forecast';
import { independentSignals, report } from '../shared/report';
import type { StoredForecast } from '../shared/types';
import { synth } from './helpers';

test('עסקת היום: תמיד כיוון עם רמות הגיוניות, והמסננים שלא עברה נשמרים', () => {
  let picks = 0, waitsTurned = 0;
  for (let seed = 1; seed < 40; seed++) {
    const A = analyze(synth(600, 3600, seed), '1h')!, H = analyze(synth(600, 14400, seed), '4h')!;
    const p = makePick('1h', A, H);
    if (!p) continue;
    picks++;
    const f = p.f;
    assert.notEqual(f.direction, 'WAIT');
    const mid = (f.entry![0] + f.entry![1]) / 2;
    if (f.direction === 'LONG') assert.ok(f.sl! < mid && f.tp! > mid);
    else assert.ok(f.sl! > mid && f.tp! < mid);
    const regular = makeForecast('1h', A, H);
    if (regular.direction === 'WAIT') { waitsTurned++; assert.ok(f.waitReasons.length, 'WAIT → חייב לפרט מה לא עבר'); }
    else assert.equal(regular.direction, f.direction);
  }
  assert.ok(picks > 30 && waitsTurned > 0);
});

test('עסקת היום נספרת בנפרד ולא חוסמת איתות רגיל', () => {
  const F = (id: string, t: number, pick = false): StoredForecast => ({
    id, horizon: '1h', tf: '1h', htf: '4h', time: t, createdAt: t, price: 100, direction: 'LONG', score: 0.5, quality: 70,
    entry: [99.5, 100.5], sl: 98, tp: 104, rr: 2, factors: [], waitReasons: pick ? [{ key: 'w.htf', p: { tf: '4h' } }] : [], alternative: null, invalidation: [], ...(pick ? { pick: true } : {}),
  } as StoredForecast);
  const s = independentSignals([F('p1', 1000, true), F('a', 1100), F('p2', 1200, true)], () => undefined);
  assert.deepEqual(s.map(x => x.id), ['p1', 'a', 'p2']);
  assert.equal(s[0].pick, true); assert.equal(s[0].waitReasons![0].key, 'w.htf');
  const r = report(s, 0, 9999);
  assert.deepEqual(r.byKind.map(k => [k.key, k.n]), [['signal', 1], ['pick', 2]]);
});
