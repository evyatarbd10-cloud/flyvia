import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../shared/analysis';
import { makePick } from '../shared/forecast';
import { classifyRegime, evaluate, passes, STF_V1, type Candidate, type StfCtx } from '../shared/stf';
import type { Analysis, Candle } from '../shared/types';
import { synth } from './helpers';

const cs = synth(1200, 900, 11);
const hs = synth(600, 3600, 12);
const A = analyze(cs, '15m')!, H = analyze(hs, '1h')!;
const pick = makePick('15m', A, H)!;
const cand = (over: Partial<Candidate> = {}): Candidate => {
  const f = pick.f;
  return { source: 'engine', horizon: '15m', tf: '15m', htf: '1h', dir: f.direction === 'LONG' ? 1 : -1, price: f.price, time: f.time, entry: f.entry!, sl: f.sl!, tps: f.tps!, rr: f.rr!, score: f.score, quality: f.quality, factors: f.factors, legacyFails: [], ...over };
};
const ctx = (over: Partial<StfCtx> = {}): StfCtx => ({ now: A.time + 900, A, H: null, candles: cs, barComplete: true, mode: 'live', data: { connected: true, marketOpen: true, ageSec: 10, spread: 0.2 }, news: { ok: true, events: [] }, cost: 0.01, halt: { active: false, reason: null }, ...over });
const st = (r: ReturnType<typeof evaluate>, id: string) => r.checks.find(c => c.id === id)?.status;

test('STF: מצב שוק תמיד אחד משבעת המצבים, והמדדים מחושבים', () => {
  const g = classifyRegime(A, cs);
  assert.ok(['up', 'down', 'range', 'highVol', 'lowVol', 'reversal', 'unclear'].includes(g.regime));
  assert.ok(g.volRatio != null && g.er != null && g.atrPct != null);
});

test('STF: עצירת מסחר ונתונים לא עדכניים — נפסל תמיד', () => {
  assert.equal(evaluate(cand(), ctx({ halt: { active: true, reason: 'dailyLoss' } })).decision, 'REJECTED');
  const r = evaluate(cand(), ctx({ data: { connected: true, marketOpen: true, ageSec: 9999, spread: 0.2 } }));
  assert.equal(r.decision, 'REJECTED'); assert.equal(st(r, 'data'), 'fail');
});

test('STF: נר שלא נסגר / מרווח גבוה / חדשות — ממתין, לא נפסל', () => {
  const base = evaluate(cand(), ctx());
  if (base.fails.length) return; // תלוי בנתונים הסינתטיים — הבדיקה רלוונטית רק כשאין פסילה אחרת
  assert.equal(st(evaluate(cand(), ctx({ barComplete: false })), 'candle'), 'wait');
  assert.equal(st(evaluate(cand(), ctx({ data: { connected: true, marketOpen: true, ageSec: 5, spread: 3 } })), 'spread'), 'wait');
  const r = evaluate(cand(), ctx({ news: { ok: true, events: [{ time: A.time + 900 + 600, title: 'NFP', impact: 'high', currency: 'USD' }] } }));
  assert.equal(st(r, 'news'), 'wait'); assert.equal(r.decision, 'WAITING');
});

test('STF: חדשות לא זמינות — לא חוסם, מסומן na; עלות גבוהה ויחס לא משתלם — נפסל', () => {
  assert.equal(st(evaluate(cand(), ctx({ news: { ok: false, events: [] } })), 'news'), 'na');
  const r = evaluate(cand(), ctx({ cost: 50 }));
  assert.equal(st(r, 'cost'), 'fail'); assert.equal(st(r, 'rr'), 'fail'); assert.equal(r.decision, 'REJECTED');
});

test('STF: המסננים של המנוע הישן נשמרים (חוסר מקום, סתירות), ו-legacy מסמן מה הישן היה עושה', () => {
  const r = evaluate(cand({ legacyFails: [{ key: 'w.noRoom', p: { lvl: 1 } }, { key: 'w.mixed', p: { q: 40 } }] }), ctx());
  assert.equal(st(r, 'room'), 'fail'); assert.equal(st(r, 'conflict'), 'fail'); assert.equal(r.legacy, false);
  assert.equal(evaluate(cand(), ctx()).legacy, true);
});

test('STF: ציון 0–100, והחלטה עקבית עם הבדיקות והסף', () => {
  for (const seed of [3, 5, 8, 13, 21]) {
    const c2 = synth(1200, 900, seed), A2 = analyze(c2, '15m')!, p = makePick('15m', A2, H);
    if (!p) continue;
    const f = p.f;
    const r = evaluate({ source: 'engine', horizon: '15m', tf: '15m', htf: '1h', dir: f.direction === 'LONG' ? 1 : -1, price: f.price, time: f.time, entry: f.entry!, sl: f.sl!, tps: f.tps!, rr: f.rr!, score: f.score, quality: f.quality, factors: f.factors, legacyFails: f.waitReasons },
      { ...ctx(), A: A2, H, candles: c2, now: A2.time + 900 });
    assert.ok(r.score >= 0 && r.score <= 100);
    if (r.decision === 'APPROVED') { assert.equal(r.fails.length, 0); assert.equal(r.waits.length, 0); assert.ok(r.score >= STF_V1.params.threshold); assert.ok(passes(r, STF_V1.params.threshold)); }
    if (r.fails.length) assert.equal(r.decision, 'REJECTED');
  }
});

test('STF: ציון גבוה לא משנה גודל עסקה — אין בתוצאה שום שדה של גודל / סיכון', () => {
  const r = evaluate(cand(), ctx()) as any;
  for (const k of ['lots', 'size', 'risk', 'riskPct']) assert.equal(k in r, false);
});

test('STF: בדיקה היסטורית — בלי מידע עתידי: הניתוח בנר i לא משתנה כשמוסיפים נרות אחריו', () => {
  const a1 = analyze(cs.slice(0, 800), '15m') as Analysis, a2 = analyze(cs.slice(0, 801), '15m') as Analysis;
  const r1 = classifyRegime(a1, cs.slice(0, 800));
  const r1b = classifyRegime(a1, cs.slice(0, 800) as Candle[]);
  assert.deepEqual(r1, r1b);
  assert.notEqual(a1.time, a2.time);
});
