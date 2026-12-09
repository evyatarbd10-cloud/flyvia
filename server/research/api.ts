/* נקודות קצה של המחקר, היסטוריית עסקאות מפורטת וייצוא */
import type express from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { StoredForecast } from '../../shared/types';
import { pnlPoints, report } from '../../shared/report';
import { costPerTrade } from '../../shared/research/backtest';
import { ACTIVE_METHODS, METHOD_AVAILABLE, METHOD_IDS, METHOD_KIND } from '../../shared/research/features';
import { config } from '../config';
import type { Forecaster } from '../forecaster';
import type { ResearchEngine } from './engine';
import { historyInfo } from './history';
import { analyzeTrade } from './lessons';
import { toCSV, toXLSX, type Sheet } from './export';

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** פעולות מנהל: רק עם ADMIN_TOKEN (השוואה בזמן קבוע) */
export const admin: express.RequestHandler = (req, res, next) => {
  const t = String(req.header('x-admin-token') || ''), k = config.adminToken;
  if (!k) { res.status(403).json({ error: 'rs.noAdmin' }); return; }
  const ok = t.length === k.length && timingSafeEqual(Buffer.from(t), Buffer.from(k));
  if (!ok) { res.status(401).json({ error: 'rs.badAdmin' }); return; }
  next();
};

export function researchRoutes(app: express.Express, engine: ResearchEngine, forecaster: Forecaster, wrap: (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => express.RequestHandler) {
  // ── ניתוח אוטומטי של כל עסקה שהסתיימה ──
  forecaster.on('outcome', (o: any) => {
    if (o.result === 'void') return;
    const f = forecaster.history.find(x => x.id === o.forecastId);
    if (!f || f.direction === 'WAIT') return;
    const byId = new Map(forecaster.history.map(x => [x.id, x] as const));
    try { engine.recordLesson(analyzeTrade(f as any, o, [...engine.lessons.values()], byId)); } catch (e: any) { console.error('lesson', e.message); }
  });


  /** עסקאות המנוע החי (כולל עסקאות היום), אחרי עלויות */
  const liveTrades = () => {
    const cost = costPerTrade(config.research.costs);
    return forecaster.signals().filter(s => s.outcome).map(s => {
      const risk = Math.abs(s.price - s.sl) || 1, net = pnlPoints(s)! - cost;
      return { s, net, r: net / risk };
    });
  };

  app.get('/api/research/summary', (_req, res) => {
    const strategies = [...engine.strategies.values()];
    const runs = engine.runs, last = runs.at(-1) ?? null;
    const live = liveTrades();
    const liveWins = live.filter(x => x.net > 0).length;
    const ranked = strategies.filter(s => s.status !== 'rejected' && s.status !== 'retired').sort((a, b) => b.score - a.score);
    const bestOos = strategies.filter(s => s.test.n >= 30 && s.status !== 'retired').sort((a, b) => (b.test.winRate ?? 0) - (a.test.winRate ?? 0))[0] ?? null;
    const allTested = new Set(runs.flatMap(r => r.tested.map(t => t.key)));
    const rejectedRows = last ? last.tested.filter(t => t.outcome === 'rejected').sort((a, b) => b.trainExp - a.trainExp).slice(0, 20) : [];
    const sig = forecaster.signals();
    const liveMethods = report(sig, 0, Infinity).methods;
    res.json({
      enabled: config.research.enabled, running: engine.running, progress: engine.progress, lastError: engine.lastError, nextRunAt: engine.nextRunAt,
      persistence: engine.table, history: historyInfo(), costs: config.research.costs, costPerTrade: costPerTrade(config.research.costs),
      criteria: config.research.criteria, budget: config.research.budget, intervalH: config.research.intervalH, adminConfigured: !!config.adminToken,
      methods: METHOD_IDS.map(m => ({ id: m, kind: METHOD_KIND[m], available: METHOD_AVAILABLE[m] })),
      counts: {
        tradesAnalyzed: engine.lessons.size, liveClosed: live.length, runs: runs.length,
        combos: allTested.size, backtests: runs.reduce((s, r) => s + r.counts.backtests, 0), strategies: strategies.length,
        indicators: ACTIVE_METHODS.length,
      },
      live: { n: live.length, winRate: live.length ? liveWins / live.length : null, exp: live.length ? r3(live.reduce((a, x) => a + x.r, 0) / live.length) : null },
      bestOos: bestOos && { id: bestOos.id, version: bestOos.version, key: bestOos.key, tf: bestOos.def.tf, winRate: bestOos.test.winRate, winCI: bestOos.test.winCI, n: bestOos.test.n, exp: bestOos.test.expectancy, pf: bestOos.test.pf, status: bestOos.status },
      top: ranked.slice(0, 5).map(brief),
      rejected: { rows: rejectedRows, strategies: strategies.filter(s => s.status === 'rejected').slice(-10).map(brief) },
      methodLift: last?.methodLift ?? [], liveMethods,
      conclusions: last?.conclusions ?? [], hypotheses: last?.hypotheses ?? [],
      versions: strategies.sort((a, b) => a.version - b.version).map(s => ({ id: s.id, version: s.version, key: s.key, tf: s.def.tf, status: s.status, createdAt: s.createdAt, parentId: s.parentId, trainExp: s.train.expectancy, testExp: s.test.expectancy, testWin: s.test.winRate, oosExp: s.oos.expectancy, score: s.score })),
      log: [...engine.log].reverse().slice(0, 120),
      active: engine.active() ? brief(engine.active()!) : null,
      lastRun: last && { id: last.id, finishedAt: last.finishedAt, durationMs: last.durationMs, counts: last.counts, source: last.source, ranges: last.ranges, testLooks: last.testLooks },
      lessons: [...engine.lessons.values()].slice(-12).reverse(),
    });
  });

  const brief = (s: import('../../shared/research/types').StrategyRecord) => {
    const f = engine.forwardStats(s.id);
    return { id: s.id, version: s.version, key: s.key, def: s.def, status: s.status, reason: s.reason, score: s.score, createdAt: s.createdAt,
      test: s.test, oos: s.oos, all: s.all, wf: { positive: s.wf.positive, total: s.wf.total }, robust: s.robust.share, baseline: s.baseline, fdr: s.fdr, overfit: s.overfit,
      checks: s.checks, forward: { n: f.n, winRate: f.winRate, exp: f.exp, netR: f.netR, open: !!f.open } };
  };

  app.get('/api/research/strategies', (_req, res) => {
    res.json([...engine.strategies.values()].sort((a, b) => b.score - a.score).map(brief));
  });
  app.get('/api/research/strategies/:id', (req, res) => {
    const s = engine.strategies.get(String(req.params.id));
    if (!s) { res.status(404).json({ error: 'rs.notFound' }); return; }
    const f = engine.forwardStats(s.id);
    res.json({ ...s, forward: { ...f, trades: (engine.forward.get(s.id) || []).slice(-100).reverse() } });
  });

  app.get('/api/research/admin-check', admin, (_req, res) => { res.json({ ok: true }); });
  app.post('/api/research/run', admin, wrap(async (_req, res) => {
    if (engine.running) { res.status(409).json({ error: 'rs.running' }); return; }
    engine.run(); res.json({ ok: true, started: true });
  }));
  for (const action of ['approve', 'rollback'] as const) {
    app.post(`/api/research/strategies/:id/${action}`, admin, wrap(async (req, res) => {
      try { await engine[action](String(req.params.id)); res.json({ ok: true }); }
      catch (e: any) { res.status(422).json({ error: e.message }); }
    }));
  }
  app.post('/api/research/deactivate', admin, wrap(async (_req, res) => { await engine.deactivate(); res.json({ ok: true }); }));

  // ── עסקה בודדת: כל הנתונים ──
  app.get('/api/trades/:id', (req, res) => {
    const f = forecaster.history.find(x => x.id === String(req.params.id));
    if (!f) { res.status(404).json({ error: 'not found' }); return; }
    res.json(tradeDetail(f));
  });
  const tradeDetail = (f: StoredForecast) => {
    const o = forecaster.outcomes.get(f.id) ?? null;
    const dir = f.direction === 'LONG' ? 1 : -1, cost = costPerTrade(config.research.costs);
    const pts = o && o.result !== 'void' ? (o.tpHits != null ? o.pnlR * Math.abs(f.price - (f.sl ?? f.price)) : (o.exitPrice - f.price) * dir) : null;
    const dirOf = (x: { score: number }) => Math.sign(x.score) * dir;
    return {
      forecast: f, outcome: o, lesson: engine.lessons.get(f.id) ?? null,
      strategy: (f as any).snapshot?.strategy ?? (f.pick ? 'engine-v1/daily-pick' : 'engine-v1'),
      pnl: pts == null ? null : {
        points: r3(pts), net: r3(pts - cost), pct: r3(pts / f.price * 100), netPct: r3((pts - cost) / f.price * 100),
        lot010: r3(pts * 10), lot010Net: r3((pts - cost) * 10), cost,
      },
      durationMin: o ? Math.round((o.exitTime - f.createdAt) / 60) : null,
      supporting: f.factors.filter(x => dirOf(x) > 0 && Math.abs(x.score) >= 0.2),
      opposing: f.factors.filter(x => dirOf(x) < 0 && Math.abs(x.score) >= 0.2),
      neutral: f.factors.filter(x => Math.abs(x.score) < 0.2),
    };
  };

  // ── ייצוא ──
  const datasets: Record<string, () => Record<string, unknown>[]> = {
    trades: () => forecaster.signals().map(s => {
      const f = forecaster.history.find(x => x.id === s.id) as any, o = s.outcome as any;
      const d = tradeDetail(f);
      return {
        id: s.id, opened: iso(s.createdAt), closed: o ? iso(o.exitTime) : null, horizon: s.horizon, direction: s.direction, daily_pick: !!s.pick,
        entry: s.price, sl: s.sl, tp: s.tp, tp1: s.tps?.[0] ?? null, tp2: s.tps?.[1] ?? null, tp3: s.tps?.[2] ?? null, tp_hits: o?.tpHits ?? null, rr: s.rr, exit: o?.exitPrice ?? null, result: o?.result ?? 'open', r: o?.pnlR ?? null,
        pnl_per_oz: d.pnl?.points ?? null, pnl_net_per_oz: d.pnl?.net ?? null, pnl_pct: d.pnl?.pct ?? null, duration_min: d.durationMin,
        quality: s.quality, mfe_r: o?.mfeR ?? null, mae_r: o?.maeR ?? null, strategy: d.strategy,
        supporting: d.supporting.map(x => x.key).join(' '), opposing: d.opposing.map(x => x.key).join(' '),
        regime: f?.snapshot?.regime ? Object.values(f.snapshot.regime).join('/') : null,
      };
    }),
    indicators: () => forecaster.signals().map(s => {
      const f = forecaster.history.find(x => x.id === s.id) as any, sn = f?.snapshot;
      const row: Record<string, unknown> = { id: s.id, opened: iso(s.createdAt), horizon: s.horizon, direction: s.direction, snapshot: sn ? 'yes' : 'no', atr_percentile: sn?.atrPctl ?? null, spread: sn?.spread ?? null, news: sn ? 'unavailable' : null };
      for (const [tf, v] of Object.entries(sn?.tfs || {})) for (const [k, x] of Object.entries(v as object)) row[`${tf}_${k}`] = x;
      for (const x of f?.factors || []) row[`factor_${x.key}`] = x.score;
      if (sn?.regime) Object.entries(sn.regime).forEach(([k, v]) => { row[`regime_${k}`] = v; });
      return row;
    }),
    lessons: () => [...engine.lessons.values()].map(l => ({ ...l, at: iso(l.at), useful: l.useful.join(' '), misleading: l.misleading.join(' '), similar: l.similar ? `${l.similar.n} @ ${Math.round((l.similar.winRate ?? 0) * 100)}%` : null, notes: l.notes.map(n => n.key).join(' ') })),
    strategies: () => [...engine.strategies.values()].map(s => ({
      version: s.version, id: s.id, key: s.key, tf: s.def.tf, sl_atr: s.def.slAtr, rr: s.def.rr, three_tps: !!s.def.scale, ordered: s.def.ordered, regime: s.def.regime ? JSON.stringify(s.def.regime) : null,
      status: s.status, score: s.score, created: iso(s.createdAt), source: s.source,
      train_n: s.train.n, train_win: s.train.winRate, train_exp: s.train.expectancy,
      val_n: s.val.n, val_win: s.val.winRate, val_exp: s.val.expectancy,
      test_n: s.test.n, test_win: s.test.winRate, test_win_ci_low: s.test.winCI[0], test_win_ci_high: s.test.winCI[1], test_exp: s.test.expectancy, test_pf: s.test.pf, test_net_r: s.test.netR,
      oos_exp_ci_low: s.oos.expCI[0], oos_exp_ci_high: s.oos.expCI[1], max_dd_r: s.all.maxDD, max_loss_streak: s.all.maxLossStreak,
      avg_win_r: s.all.avgWinR, avg_loss_r: s.all.avgLossR, wf: `${s.wf.positive}/${s.wf.total}`, robust: s.robust.share, baseline_random: s.baseline.random, fdr: s.fdr, overfit_ratio: s.overfit,
    })),
    combinations: () => engine.runs.flatMap(r => r.tested.map(t => ({ run: r.id, run_at: iso(r.finishedAt), ...t }))),
    versions: () => [...engine.strategies.values()].sort((a, b) => a.version - b.version).map(s => ({ version: s.version, id: s.id, parent: s.parentId, key: s.key, tf: s.def.tf, status: s.status, created: iso(s.createdAt), run: s.runId })),
    stats: () => [...engine.strategies.values()].flatMap(s => [
      ...s.checks.map(c => ({ version: s.version, key: s.key, test: c.id, passed: c.ok, value: c.value, target: c.target })),
      ...s.wf.folds.map((f, i) => ({ version: s.version, key: s.key, test: `walk_forward_${i + 1}`, passed: f.exp > 0, value: `${f.exp}R / ${f.n}`, target: '> 0' })),
      ...s.robust.variants.map(v => ({ version: s.version, key: s.key, test: `robust_${v.label}`, passed: v.exp > 0, value: `${v.exp}R / ${v.n}`, target: '> 0' })),
    ]),
  };
  app.get('/api/export', (req, res) => {
    const ds = String(req.query.dataset || 'all'), fmt = String(req.query.format || 'json');
    const names = ds === 'all' ? Object.keys(datasets) : [ds];
    if (!names.every(n => datasets[n]) || !['csv', 'json', 'xlsx'].includes(fmt)) { res.status(400).json({ error: 'bad dataset/format' }); return; }
    if (fmt === 'csv' && names.length > 1) { res.status(400).json({ error: 'csv: one dataset at a time' }); return; }
    const stamp = new Date().toISOString().slice(0, 10), file = `gold-ai-${ds}-${stamp}.${fmt}`;
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    if (fmt === 'json') { res.json(Object.fromEntries(names.map(n => [n, datasets[n]()]))); return; }
    if (fmt === 'csv') { res.type('text/csv; charset=utf-8').send(toCSV(datasets[names[0]]())); return; }
    const sheets: Sheet[] = names.map(n => ({ name: n, rows: datasets[n]() }));
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(toXLSX(sheets));
  });
}

const iso = (t: number | null | undefined) => (t == null ? null : new Date(t * 1000).toISOString());
