import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSwissquote, xauClosedAt } from '../server/providers/hybrid';

test('Swissquote: בוחר את המרווח הצר מהציטוט העדכני', () => {
  const q = parseSwissquote([
    { ts: 1_700_000_000_000, spreadProfilePrices: [{ spreadProfile: 'standard', bid: 3700, ask: 3700.6 }, { spreadProfile: 'prime', bid: 3700.2, ask: 3700.4 }] },
    { ts: 1_699_999_000_000, spreadProfilePrices: [{ spreadProfile: 'prime', bid: 3690, ask: 3690.1 }] },
  ]);
  assert.deepEqual(q, { bid: 3700.2, ask: 3700.4, ts: 1_700_000_000 });
});

test('Swissquote: תשובה לא תקינה ⇒ null', () => {
  assert.equal(parseSwissquote({ hello: 1 }), null);
  assert.equal(parseSwissquote([{ spreadProfilePrices: [{ bid: 0, ask: 0 }] }]), null);
  assert.equal(parseSwissquote([{ spreadProfilePrices: [{ bid: 3700, ask: 3600 }] }]), null); // ask < bid
});

test('שעות סגירת זהב בסוף שבוע', () => {
  const at = (s: string) => Date.parse(s) / 1000;
  assert.equal(xauClosedAt(at('2026-12-04T21:59:00Z'), '1m'), false); // שישי לפני הסגירה
  assert.equal(xauClosedAt(at('2026-12-04T22:00:00Z'), '1m'), true);
  assert.equal(xauClosedAt(at('2026-12-05T12:00:00Z'), '1h'), true);  // שבת
  assert.equal(xauClosedAt(at('2026-12-06T22:30:00Z'), '1m'), true);  // ראשון לפני הפתיחה
  assert.equal(xauClosedAt(at('2026-12-06T23:00:00Z'), '1m'), false);
  assert.equal(xauClosedAt(at('2026-12-07T00:00:00Z'), '1d'), false); // יום שני
  assert.equal(xauClosedAt(at('2026-12-06T00:00:00Z'), '1d'), true);
});
