import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Forecaster } from '../server/forecaster';
import { config } from '../server/config';

const sig = (over: any) => ({ id: 'a', horizon: '5m', direction: 'LONG', createdAt: 1000, price: 100, sl: 90, tp: 110, rr: 1, quality: 70, factors: [], outcome: null, ...over });

test('pause: no extra trade while one is open, or within the cooldown after a close — unless quality is exceptional', () => {
  const F = new Forecaster({} as any);
  const f = { direction: 'LONG', quality: 70 } as any;
  (F as any).signals = () => [sig({})];
  assert.equal(F.pauseReason(f, 2000)?.key, 'w.pauseOpen');
  assert.equal(F.pauseReason({ ...f, quality: 100 }, 2000)?.key, 'w.pauseOpen'); // default: no exception
  config.spacing.minQuality = 90;
  assert.equal(F.pauseReason({ ...f, quality: 95 }, 2000), null);
  config.spacing.minQuality = 101;
  (F as any).signals = () => [sig({ outcome: { exitTime: 1900 } })];
  assert.equal(F.pauseReason(f, 2000)?.key, 'w.pauseCool');     // 100s after close
  assert.equal(F.pauseReason(f, 1900 + 16 * 60), null);         // after 15 min
});

test('same idea on two horizons: a 1h LONG is not opened while a 5m LONG is open, even at quality 100', () => {
  const F = new Forecaster({} as any);
  (F as any).signals = () => [sig({ horizon: '5m', direction: 'LONG' })];
  assert.equal(F.pauseReason({ horizon: '1h', direction: 'LONG', quality: 100 } as any, 2000)?.key, 'w.pauseOpen');
});
