import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleStart, scaleStep, scalePnl } from '../shared/scaleout';

test('notify-only trail: 30-pip steps counted, stop stays until TP1', () => {
  const S = scaleStart(1, 3778.98, 3767.55, [3786.06, 3792.58, 3806.71], 3, false);
  scaleStep(S, 3784.05, 3780.2);          // +$5 → step 1, stop unchanged
  assert.equal(S.steps, 1); assert.equal(S.stop, 3767.55);
  scaleStep(S, 3781.37, 3778.73);         // the 16:08 dip no longer closes it
  assert.equal(S.done, false);
  scaleStep(S, 3786.5, 3783);             // TP1 → stop to entry
  assert.equal(S.hits, 1); assert.equal(S.stop, 3778.98);
  scaleStep(S, 3785, 3778.5);             // back to entry → closed, still a profit
  assert.equal(S.done, true); assert.ok(scalePnl(S) > 0);
});
