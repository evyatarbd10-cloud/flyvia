import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, findSwings, marketStructure } from '../shared/analysis';
import { makeForecast } from '../shared/forecast';
import { positionSize } from '../shared/risk';
import { synth } from './helpers';

test('analysis runs and produces all components', () => {
  const c = synth(1000, 300);
  const a = analyze(c, '5m')!;
  assert.ok(a);
  assert.ok(a.atr > 0 && a.rsi >= 0 && a.rsi <= 100);
  assert.ok(a.structure.length > 0, 'structure events');
  assert.ok(a.levels.length > 0, 'levels');
  assert.ok(a.zones.some(z => z.type === 'fvg'), 'fvg');
  assert.ok(a.zones.some(z => z.type === 'ob'), 'order blocks');
  assert.ok(a.fib, 'fib');
  for (const l of a.levels) assert.equal(l.kind, l.price > a.price ? 'resistance' : 'support');
  console.log('state', a.state, 'trend', a.trend, 'zones', a.zones.map(z => z.label + z.dir).join(' '), 'patterns', a.patterns.map(p => p.name).join(','), 'breakouts', a.breakouts.length);
});

test('no look-ahead: structure of a prefix equals the same part of the full history', () => {
  const c = synth(900, 300, 3);
  const full = marketStructure(c, findSwings(c)).events;
  for (const cut of [300, 500, 777]) {
    const pre = c.slice(0, cut);
    const part = marketStructure(pre, findSwings(pre)).events;
    const fullPart = full.filter(e => e.idx < cut);
    assert.deepEqual(part, fullPart, `cut ${cut}`);
  }
});

test('incomplete candles are ignored', () => {
  const c = synth(300, 300);
  const a1 = analyze(c, '5m')!;
  const withOpen = [...c, { ...c[c.length - 1], time: c[c.length - 1].time + 300, close: 9999, high: 9999, complete: false }];
  const a2 = analyze(withOpen, '5m')!;
  assert.equal(a1.price, a2.price);
});

test('forecast levels are consistent', () => {
  let counts = { LONG: 0, SHORT: 0, WAIT: 0 };
  for (let seed = 1; seed < 40; seed++) {
    const A = analyze(synth(600, 300, seed), '5m')!;
    const H = analyze(synth(600, 900, seed), '15m')!;
    const f = makeForecast('5m', A, H);
    counts[f.direction]++;
    assert.ok(f.quality >= 0 && f.quality <= 100);
    if (f.direction === 'WAIT') { assert.equal(f.sl, null); assert.ok(f.waitReasons.length); continue; }
    const mid = (f.entry![0] + f.entry![1]) / 2;
    if (f.direction === 'LONG') assert.ok(f.sl! < f.entry![0] && f.tp! > mid, JSON.stringify(f));
    else assert.ok(f.sl! > f.entry![1] && f.tp! < mid, JSON.stringify(f));
    assert.ok(f.rr! >= 1.3, 'rr');
  }
  console.log('forecast directions', counts);
});

test('position sizing', () => {
  const r = positionSize({ balance: 10000, riskPct: 1, slDistance: 5 });
  assert.equal(r.lots, 0.2); // 100$ / (5$ * 100oz)
  assert.equal(r.lossAtSl, 100);
  assert.ok(positionSize({ balance: 100, riskPct: 1, slDistance: 50 }).tooSmall);
});
