/* נקודות קצה של Smart Trade Filter: מסך בקרה, ניתוח תקופתי והצעות לשיפור, ופעולות מנהל (חזרה למסחר, אישור גרסה, חזרה לגרסה קודמת).
   כל המספרים מחושבים מהחלטות ותוצאות שנשמרו בפועל — אחרי עלויות. */
import type express from 'express';
import type { Msg } from '../shared/types';
import { costPerTrade } from '../shared/research/backtest';
import { CHECK_IDS, REGIMES_STF, type CheckId } from '../shared/stf';
import { config } from './config';
import type { Forecaster } from './forecaster';
import type { SmartFilter, StfRec } from './stf';
import { admin } from './research/api';

const r2 = (v: number) => Math.round(v * 100) / 100;
interface Agg { n: number; wins: number; sumR: number; avgR: number | null; win: number | null }
const agg = (xs: number[]): Agg => ({ n: xs.length, wins: xs.filter(x => x > 0).length, sumR: r2(xs.reduce((s, x) => s + x, 0)), avgR: xs.length ? r2(xs.reduce((s, x) => s + x, 0) / xs.length) : null, win: xs.length ? r2(xs.filter(x => x > 0).length / xs.length) : null });
const hourOf = (t: number) => +new Intl.DateTimeFormat('en-US', { timeZone: config.dailyPickTz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(t * 1000));

export function stfRoutes(app: express.Express, stf: SmartFilter, forecaster: Forecaster, wrap: (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => express.RequestHandler) {
  /** R נטו של רשומה: עסקה אמיתית (מהתוצאה שלה) או וירטואלית */
  const netOf = (r: StfRec): number | null => {
    if (r.forecastId) {
      const f = forecaster.history.find(x => x.id === r.forecastId), o = forecaster.outcomes.get(r.forecastId);
      if (!f || !o || o.result === 'void') return null;
      return r2(o.pnlR - costPerTrade(config.research.costs) / (Math.abs(f.price - (f.sl ?? f.price)) || 1));
    }
    return stf.shadowOut.get(r.id)?.netR ?? null;
  };

  app.get('/api/stf', (_req, res) => {
    const recs = stf.recs;
    const approved = recs.filter(r => r.decision === 'APPROVED' && r.forecastId);
    // נפסלו: עסקאות וירטואליות, וגם עסקאות שבוצעו במצב מעקב למרות שהסינון היה פוסל (עם התוצאה האמיתית)
    const shadows = recs.filter(r => r.shadow || (r.forecastId && r.decision !== 'APPROVED'));
    const withR = (xs: StfRec[]) => xs.map(r => ({ r, v: netOf(r) })).filter(x => x.v != null) as { r: StfRec; v: number }[];
    const A = withR(approved), S = withR(shadows);
    const rej = S.filter(x => x.r.decision === 'REJECTED'), exp = S.filter(x => x.r.decision === 'EXPIRED');

    // לפני / אחרי: "לפני" = מה שהמנוע הישן היה פותח (גם עסקאות שהסינון פסל, לפי התוצאה הווירטואלית שלהן)
    const before = [...A, ...S].filter(x => x.r.legacy && x.r.source === 'engine').map(x => x.v);
    const after = A.filter(x => x.r.source === 'engine').map(x => x.v);

    // ביצועי כל מסנן: עסקאות שנפסלו בגללו (גם כשלא היה היחיד), ואלה שנפסלו רק בגללו
    const filters = (CHECK_IDS as readonly CheckId[]).map(id => {
      const hit = rej.filter(x => x.r.fails.includes(id)), sole = hit.filter(x => x.r.fails.length === 1);
      const vs = hit.map(x => x.v);
      return { id, sole: sole.length, ...agg(vs), saved: r2(-vs.filter(v => v <= 0).reduce((s, v) => s + v, 0)), missed: r2(vs.filter(v => v > 0).reduce((s, v) => s + v, 0)) };
    }).filter(x => x.n > 0);
    const waitsAll = Object.fromEntries((CHECK_IDS as readonly CheckId[]).map(id => [id, exp.filter(x => x.r.waits.includes(id)).length]));

    // מתי מפסידים: לפי שעה (שעון ישראל) ומצב שוק
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, ...agg(A.filter(x => hourOf(x.r.at) === h).map(x => x.v)), shadow: agg(rej.filter(x => hourOf(x.r.at) === h).map(x => x.v)) })).filter(x => x.n || x.shadow.n);
    const regimes = REGIMES_STF.map(g => ({ regime: g, ...agg(A.filter(x => x.r.regime === g).map(x => x.v)), shadow: agg(rej.filter(x => x.r.regime === g).map(x => x.v)) }));
    // שילובי שיטות: אילו שיטות תמכו בעסקה
    const comboMap = new Map<string, number[]>();
    for (const x of [...A, ...rej]) { const k = [...new Set(x.r.factors.filter(f => Math.sign(f.s) === x.r.dir).map(f => f.m))].sort().join('+') || '—'; comboMap.set(k, [...(comboMap.get(k) || []), x.v]); }
    const combos = [...comboMap].map(([k, vs]) => ({ k, ...agg(vs) })).filter(x => x.n >= 3).sort((a, b) => (b.avgR ?? 0) - (a.avgR ?? 0)).slice(0, 12);

    // ביקורת עצמית
    const reviews = [...stf.reviews.values()].sort((a, b) => b.at - a.at);
    const tr = reviews.filter(r => r.kind === 'trade');
    const verdicts = Object.fromEntries(['good', 'lucky', 'natural', 'logic', 'filterRight', 'filterMissed'].map(v => [v, reviews.filter(r => r.verdict === v).length]));
    const losing = tr.filter(r => r.netR <= 0);
    const misl = new Map<string, number>(); for (const r of losing) for (const m of r.misleading) misl.set(m, (misl.get(m) ?? 0) + 1);

    // הצעות לשיפור — לא מופעלות לבד. כל שינוי: בדיקה היסטורית, מחוץ למדגם, דמו ואישור
    const sg: Msg[] = [];
    for (const f of filters) {
      if (f.n < 10) continue;
      if (f.missed > f.saved * 1.5) sg.push({ key: 'sg.loosen', p: { id: f.id, n: f.n, w: Math.round((f.win ?? 0) * 100), m: f.missed, s: f.saved } });
      else if (f.saved > f.missed * 1.5) sg.push({ key: 'sg.keep', p: { id: f.id, n: f.n, m: f.missed, s: f.saved } });
    }
    for (const h of hours) if (h.n >= 5 && (h.avgR ?? 0) <= -0.3) sg.push({ key: 'sg.hour', p: { h: h.h, n: h.n, r: h.avgR! } });
    for (const g of regimes) if (g.n >= 5 && (g.avgR ?? 0) <= -0.3) sg.push({ key: 'sg.regime', p: { g: g.regime, n: g.n, r: g.avgR! } });
    if (losing.length >= 8) {
      const late = losing.filter(r => r.timing === 'late').length, early = losing.filter(r => r.timing === 'early').length;
      if (late / losing.length >= 0.4) sg.push({ key: 'sg.late', p: { n: late, all: losing.length } });
      if (early / losing.length >= 0.4) sg.push({ key: 'sg.early', p: { n: early, all: losing.length } });
    }
    for (const a of stf.study?.ablation ?? []) if (a.verdict === 'hurts') sg.push({ key: 'sg.histHurts', p: { id: a.id, r: r2(a.seg.test.dR) } });

    const days = [...stf.tally].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14).map(([d, c]) => ({ d, c: Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith('_'))) }));
    const p = stf.proposal();
    const list = (xs: StfRec[]) => xs.slice(-60).reverse().map(r => ({ ...r, netR: netOf(r), out: stf.shadowOut.get(r.id) ?? null, review: stf.reviews.get(r.forecastId ?? r.id) ?? null }));
    res.json({
      active: stf.active(), versions: stf.versions, proposal: p ? { ...p, live: stf.proposalLive(p) } : null, proposals: stf.proposals.slice(-10),
      halt: stf.halt, limits: config.stf, adminConfigured: !!config.adminToken, persistence: stf.table,
      news: { ok: stf.news.ok, error: stf.news.error, enabled: !!config.stf.newsUrl, upcoming: stf.news.upcoming(48).slice(0, 12) },
      current: Object.fromEntries([...stf.last].map(([h, r]) => [h, { decision: stf.waiting.has(h) ? 'WAITING' : r.decision, score: r.score, regime: r.regime, checks: r.checks, components: r.components, at: r.at, netRR: r.netRR, costR: r.costR }])),
      waiting: [...stf.waiting].map(([h, w]) => ({ h, bars: w.bars, max: stf.active().params.maxWaitBars, rec: w.rec })),
      approved: list(approved), rejected: list(recs.filter(r => (r.shadow || r.forecastId) && r.decision === 'REJECTED')), expired: list(recs.filter(r => r.shadow && r.decision === 'EXPIRED')), mode: config.stf.mode,
      stats: {
        approved: agg(A.map(x => x.v)), approvedOpen: approved.length - A.length,
        rejected: { ...agg(rej.map(x => x.v)), saved: r2(-rej.filter(x => x.v <= 0).reduce((s, x) => s + x.v, 0)), missed: r2(rej.filter(x => x.v > 0).reduce((s, x) => s + x.v, 0)), open: shadows.filter(r => r.decision === 'REJECTED').length - rej.length },
        expired: agg(exp.map(x => x.v)),
        before: agg(before), after: agg(after),
        filters, waits: waitsAll, hours, regimes, combos,
        reviews: { verdicts, timing: { early: tr.filter(r => r.timing === 'early').length, late: tr.filter(r => r.timing === 'late').length, ok: tr.filter(r => r.timing === 'ok').length }, misleading: [...misl].sort((a, b) => b[1] - a[1]).slice(0, 6), waitBetter: tr.filter(r => r.waitBetterR != null).length, n: tr.length },
      },
      reviews: reviews.slice(0, 40), suggestions: sg, days, study: stf.study,
    });
  });

  app.post('/api/stf/resume', admin, wrap(async (_req, res) => { res.json({ ok: stf.resume() }); }));
  app.post('/api/stf/approve', admin, wrap(async (_req, res) => { const r = stf.approveProposal(); res.status(r.ok ? 200 : 422).json(r); }));
  app.post('/api/stf/rollback', admin, wrap(async (req, res) => { const ok = stf.rollback(String(req.body?.id || '')); res.status(ok ? 200 : 422).json({ ok }); }));
}
