import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'auto-'));
process.env.SUPABASE_URL = '';
const { DemoService, AUTO } = await import('../server/demo');

function hub(price: number) {
  const h: any = { tick: { time: Date.now() / 1000, bid: price, ask: price + 0.2, mid: price + 0.1 }, provider: { pollSec: null },
    isLive: () => true, maxPriceAge: () => 15, status: () => ({ feed: 'x', connected: true }), on: () => h };
  return h;
}
const sig = (over: any = {}) => ({ id: 'f1', horizon: '15m', direction: 'LONG', price: 2000, sl: 1995, tp: 2010, tps: [2005, 2010, 2015], factors: [], ...over }) as any;

test('דמו אוטומטי: עסקה = שלוש פוזיציות, סה״כ סיכון ≤ 1% מההון, יעד שונה לכל שליש', async () => {
  const H = hub(2000), d = new DemoService(H, { current: {} } as any);
  await d.init();
  await d.autoTrade(sig());
  const s = await d.autoSummary();
  assert.equal(s.positions.length, 3);
  assert.deepEqual(s.positions.map((p: any) => p.tp), [2005, 2010, 2015]);
  const risk = s.positions.reduce((x: number, p: any) => x + (p.entry - p.sl) * p.lots * 100 + p.commission, 0);
  assert.ok(risk <= s.equity * 0.01 + 1e-6, `risk ${risk}`);
  assert.ok(s.positions.every((p: any) => p.entry === 2000.25)); // Ask + החלקה
});

test('דמו אוטומטי: קידום סטופ רק לטובה; סיום העסקה במערכת סוגר את מה שנשאר', async () => {
  const H = hub(2000), d = new DemoService(H, { current: {} } as any);
  await d.init();
  const f = sig({ id: 'f2' });
  await d.autoTrade(f);
  await d.autoModify(f, 2000.25);
  let s = await d.autoSummary();
  assert.ok(s.positions.filter((p: any) => p.reason.startsWith('auto:f2:')).every((p: any) => p.sl === 2000.25));
  await d.autoModify(f, 1990); // אחורה — לא זז
  s = await d.autoSummary();
  assert.ok(s.positions.filter((p: any) => p.reason.startsWith('auto:f2:')).every((p: any) => p.sl === 2000.25));
  await d.autoSync('f2');
  s = await d.autoSummary();
  assert.equal(s.positions.filter((p: any) => p.reason.startsWith('auto:f2:')).length, 0);
  const j = await d.autoJournal();
  assert.ok(j.trades.some((x: any) => x.closeReason === 'sync'));
});

test('דמו אוטומטי: סטופ שכבר נחצה / רחוק מדי — לא נפתח ונרשם למה', async () => {
  const H = hub(2000), d = new DemoService(H, { current: {} } as any);
  await d.init();
  await d.autoTrade(sig({ id: 'f3', sl: 2001 }));
  await d.autoTrade(sig({ id: 'f4', sl: 1000, tps: [3000, 4000, 5000] }));
  const s = await d.autoSummary();
  assert.equal(s.positions.filter((p: any) => /auto:f[34]:/.test(p.reason)).length, 0);
  const codes = s.rejected.map((r: any) => r.reason);
  assert.ok(codes.includes('e.badSl')); assert.ok(codes.includes('e.tooSmall'));
  assert.equal(AUTO, 'auto');
});
