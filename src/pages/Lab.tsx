/* Strategy Lab — כל האסטרטגיות שהמנוע בדק, מדורגות לפי רווחיות, יציבות, סיכון ואמינות סטטיסטית (לא לפי אחוז הצלחה בלבד) */
import { useState } from 'react';
import type { StrategyRecord, StrategyStatus, ForwardTrade } from '../../shared/research/types';
import type { Metrics } from '../../shared/research/backtest';
import { ApiError, fmt, fmtTime, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, btnCls, cx } from '../components/ui';
import { AdminBox, ComboLabel, Kpi, Legend, SegCurve, StatusBadge, pct, sgn, tone, useAdmin } from './research/common';

type Brief = Pick<StrategyRecord, 'id' | 'version' | 'key' | 'def' | 'status' | 'reason' | 'score' | 'createdAt' | 'test' | 'oos' | 'all' | 'baseline' | 'fdr' | 'overfit' | 'checks'> & { wf: { positive: number; total: number }; robust: number; forward: { n: number; winRate: number | null; exp: number | null; netR: number; open: boolean } };
type Detail = StrategyRecord & { forward: { n: number; wins: number; winRate: number | null; exp: number | null; netR: number; ci: [number, number] | null; open: ForwardTrade | null; trades: ForwardTrade[] } };

const FILTERS: (StrategyStatus | 'all' | 'live')[] = ['all', 'live', 'active', 'research', 'retired', 'rejected'];

export function LabPage() {
  const { t, lang } = useI18n();
  const { data: list } = useResource<Brief[]>('/api/research/strategies', ['research']);
  const { data: sum, reload } = useResource<any>('/api/research/summary', ['research']);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [sel, setSel] = useState<string | null>(null);
  const admin = useAdmin();
  const [msg, setMsg] = useState<string | null>(null);
  const rows = (list || []).filter(s => filter === 'all' ? true : filter === 'live' ? ['forward', 'awaiting_approval'].includes(s.status) : s.status === filter);
  const runNow = async () => { setMsg(null); try { await admin.call('/api/research/run'); setMsg(t('lab.started')); setTimeout(reload, 1500); } catch (e) { setMsg(t(e instanceof ApiError ? e.code : 'e.network')); } };

  return (
    <div className="space-y-4">
      <ModeBanner active={sum?.active ?? null} />

      <Card title={t('lab.title')} right={sum?.running ? <span className="text-xs text-gold-300">⏳ {t('lab.running')} · {t('lab.phase.' + (sum.progress?.phase || 'collect'))} {sum.progress ? `${sum.progress.done}/${sum.progress.total}` : ''}</span> : null}>
        <p className="mb-3 text-sm text-ink-300">{t('lab.intro')}</p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Kpi label={t('lab.k.strategies')} value={list?.length ?? '—'} sub={t('lab.k.combos', { n: sum?.counts.combos ?? 0 })} />
          <Kpi label={t('lab.k.backtests')} value={sum?.counts.backtests ?? '—'} sub={t('lab.k.runs', { n: sum?.counts.runs ?? 0 })} />
          <Kpi label={t('lab.k.lastRun')} value={<span className="text-sm">{sum?.lastRun ? fmtTime(sum.lastRun.finishedAt, lang, true) : '—'}</span>} sub={sum?.nextRunAt ? t('lab.k.next', { t: fmtTime(sum.nextRunAt, lang, true) }) : undefined} />
          <Kpi label={t('lab.k.costs')} value={<span className="text-sm">{fmt(sum?.costPerTrade)}$</span>} sub={t('lab.k.costsSub', { s: fmt(sum?.costs.spread), sl: fmt(sum?.costs.slippage) })} />
        </div>
        {sum?.history && <p className="mt-3 text-[11px] text-ink-400">{t('lab.data')}: {sum.history.map((h: any) => `${h.tf}: ${h.bars} ${t('lab.bars')}${h.from ? ` (${fmtTime(h.from, lang, true).split(',')[0]} – ${fmtTime(h.to, lang, true).split(',')[0]})` : ''}`).join(' · ')} · {sum.history[0]?.source === 'simulated' ? <b className="text-bear">{t('lab.simulated')}</b> : t('lab.paxg')}</p>}
        {sum?.lastError && <p className="mt-2 rounded-lg bg-bear/10 px-3 py-2 text-xs text-bear">{sum.lastError}</p>}
        {sum && sum.persistence !== 'research_events' && <p className="mt-2 text-[11px] text-ink-500">{t('lab.persistFallback')}</p>}
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-semibold text-gold-300">{t('lab.criteria')}</summary>
          {sum && <ul className="mt-2 grid gap-1 text-xs text-ink-300 sm:grid-cols-2">
            <li>• {t('lab.c.win', { v: Math.round(sum.criteria.minWinRate * 100) })}</li><li>• {t('lab.c.pf', { v: sum.criteria.minPF })}</li>
            <li>• {t('lab.c.exp')}</li><li>• {t('lab.c.n', { v: sum.criteria.minTrades })}</li>
            <li>• {t('lab.c.dd', { v: sum.criteria.maxDD })}</li><li>• {t('lab.c.oos')}</li>
            <li>• {t('lab.c.wf', { v: Math.round(sum.criteria.minWfShare * 100) })}</li><li>• {t('lab.c.robust', { v: Math.round(sum.criteria.minRobust * 100) })}</li>
            <li>• {t('lab.c.base')}</li><li>• {t('lab.c.fdr')}</li><li>• {t('lab.c.fwd', { v: sum.criteria.forwardMin })}</li><li>• {t('lab.c.user')}</li>
          </ul>}
          <p className="mt-2 text-[11px] text-ink-400">{t('lab.winDef')}</p>
        </details>
        <div className="mt-3 border-t border-ink-800 pt-3">
          <div className="mb-1 text-xs text-ink-400">{t('lab.adminTitle')}</div>
          <AdminBox configured={!!sum?.adminConfigured} />
          {sum?.adminConfigured && admin.token && <div className="mt-2 flex flex-wrap items-center gap-2"><button type="button" className={btnCls.ghost} disabled={sum?.running} onClick={runNow}>{t('lab.runNow')}</button>{msg && <span className="text-xs text-ink-300">{msg}</span>}</div>}
        </div>
      </Card>

      <Card title={t('lab.list')}>
        <div className="mb-3 flex flex-wrap gap-1.5">{FILTERS.map(f => <button key={f} type="button" onClick={() => setFilter(f)} className={cx('min-h-[32px] rounded-lg px-3 text-xs', filter === f ? 'bg-gold-500/15 text-gold-300 ring-1 ring-gold-600/40' : 'bg-ink-800 text-ink-300')}>{t('lab.f.' + f)}</button>)}</div>
        <p className="mb-2 text-[11px] text-ink-400">{t('lab.rankNote')}</p>
        {!list ? <Empty>{t('common.loading')}</Empty> : !rows.length ? <Empty>{sum?.counts.runs ? t('lab.none') : t('lab.noRuns')}</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <thead className="text-[11px] text-ink-400"><tr className="border-b border-ink-700">
                <th className="py-2 text-start">{t('lab.col.score')}</th><th className="text-start">v</th><th className="text-start">{t('lab.col.combo')}</th><th>TF</th><th className="text-start">{t('lab.col.status')}</th>
                <th className="text-end">{t('lab.col.n')}</th><th className="text-end">{t('lab.col.win')}</th><th className="text-end">{t('lab.col.avgWin')}</th><th className="text-end">{t('lab.col.avgLoss')}</th>
                <th className="text-end">{t('lab.col.net')}</th><th className="text-end">PF</th><th className="text-end">{t('lab.col.exp')}</th><th className="text-end">{t('lab.col.dd')}</th><th className="text-end">{t('lab.col.streak')}</th><th className="text-end">R:R</th><th className="text-end">{t('lab.col.unc')}</th><th className="text-end">{t('lab.col.fwd')}</th>
              </tr></thead>
              <tbody className="num">{rows.map(s => (
                <tr key={s.id} onClick={() => setSel(sel === s.id ? null : s.id)} className={cx('cursor-pointer border-b border-ink-800 hover:bg-ink-800/40', sel === s.id && 'bg-ink-800/60')}>
                  <td className="py-2"><b className="text-gold-300">{s.score}</b></td><td>{s.version}</td><td className="font-sans"><ComboLabel k={s.key} /></td><td className="text-center">{s.def.tf}{s.def.scale && <span className="ms-1 rounded bg-gold-500/10 px-1 text-[10px] text-gold-300">3TP</span>}</td><td className="font-sans"><StatusBadge s={s.status} /></td>
                  <td className="text-end">{s.test.n}<span className="text-ink-500">/{s.all.n}</span></td>
                  <td className={cx('text-end', (s.test.winRate ?? 0) >= 0.7 ? 'text-bull' : '')}>{pct(s.test.winRate)}</td>
                  <td className="text-end text-bull">{sgn(s.test.avgWinR)}</td><td className="text-end text-bear">{sgn(s.test.avgLossR)}</td>
                  <td className={cx('text-end', tone(s.test.netR))}>{sgn(s.test.netR, 1)}R</td><td className="text-end">{s.test.pf == null ? '∞' : fmt(s.test.pf)}</td>
                  <td className={cx('text-end', tone(s.test.expectancy))}>{sgn(s.test.expectancy, 3)}</td><td className="text-end">{fmt(s.all.maxDD, 1)}R</td><td className="text-end">{s.all.maxLossStreak}</td><td className="text-end">{fmt(s.test.rr, 1)}</td>
                  <td className="text-end text-[11px] text-ink-400">±{Math.round(((s.test.winCI[1] - s.test.winCI[0]) / 2) * 100)}%</td>
                  <td className="text-end">{s.forward.n ? <span className={tone(s.forward.exp)}>{s.forward.n} · {sgn(s.forward.exp)}</span> : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>

      {sel && <StrategyDetail id={sel} adminConfigured={!!sum?.adminConfigured} onChanged={reload} />}
    </div>
  );
}

export function ModeBanner({ active }: { active: { version: number; key: string; def?: { tf: string }; tf?: string } | null }) {
  const { t } = useI18n();
  return active
    ? <div className="rounded-xl border border-bull/40 bg-bull/10 px-4 py-3 text-sm text-bull">🏅 <b>{t('mode.active', { v: active.version })}</b> <span className="text-ink-200"><ComboLabel k={active.key} /></span></div>
    : <div className="rounded-xl border border-gold-500/40 bg-gold-500/10 px-4 py-3"><b className="text-gold-300">⛔ NO TRADE</b> <span className="text-sm text-gold-100">— {t('mode.noTrade')}</span></div>;
}

function StrategyDetail({ id, adminConfigured, onChanged }: { id: string; adminConfigured: boolean; onChanged: () => void }) {
  const { t, tm, lang } = useI18n();
  const { data: s, reload } = useResource<Detail>(`/api/research/strategies/${id}`, ['research']);
  const admin = useAdmin();
  const [msg, setMsg] = useState<string | null>(null);
  if (!s) return <Card><Empty>{t('common.loading')}</Empty></Card>;
  const act = async (a: 'approve' | 'rollback') => { setMsg(null); try { await admin.call(`/api/research/strategies/${id}/${a}`); setMsg(t('lab.done')); reload(); onChanged(); } catch (e) { setMsg(t(e instanceof ApiError ? e.code : 'e.network')); } };
  const seg = (k: string, m: Metrics) => (
    <tr key={k} className="border-b border-ink-800"><td className="py-1.5 font-sans">{t(k)}</td><td className="text-end">{m.n}</td><td className="text-end">{pct(m.winRate)} <span className="text-[10px] text-ink-500">[{pct(m.winCI[0])}–{pct(m.winCI[1])}]</span></td>
      <td className={cx('text-end', tone(m.expectancy))}>{sgn(m.expectancy, 3)}{isFinite(m.expCI[0]) && <span className="text-[10px] text-ink-500"> [{fmt(m.expCI[0], 2)}, {fmt(m.expCI[1], 2)}]</span>}</td>
      <td className="text-end">{m.pf == null ? '∞' : fmt(m.pf)}</td><td className={cx('text-end', tone(m.netR))}>{sgn(m.netR, 1)}</td><td className={cx('text-end', tone(m.net$))}>{sgn(m.net$, 1)}$</td><td className="text-end">{fmt(m.maxDD, 1)}</td><td className="text-end">{m.maxLossStreak}</td><td className="text-end">{m.tp}/{m.sl}/{m.timeout}</td></tr>
  );
  const kinds = ['trend', 'vol', 'session', 'event'] as const;
  return (
    <Card title={<span className="flex flex-wrap items-center gap-2">v{s.version} · <ComboLabel k={s.key} /> · {s.def.tf}</span>} right={<StatusBadge s={s.status} />}>
      <p className="mb-3 text-xs text-ink-400">{t(s.def.scale ? 'lab.defLine3' : 'lab.defLine', { sl: s.def.slAtr, rr: s.def.rr, r1: fmt(s.def.rr / 3, 1), r2: fmt(s.def.rr * 2 / 3, 1), w: s.def.window, mb: s.def.maxBars, o: s.def.ordered ? t('lab.ordered') : t('lab.unordered') })} · {t('lab.created')} <span className="num">{fmtTime(s.createdAt, lang, true)}</span>{s.reason && <> · {tm(s.reason)}</>}</p>

      <div className="grid gap-4 xl:grid-cols-2">
        <div>
          <h3 className="mb-2 text-xs font-semibold text-gold-300">{t('lab.checks')}</h3>
          <ul className="space-y-1 text-sm">{s.checks.map(c => (
            <li key={c.id} className="flex items-center justify-between gap-2 border-b border-ink-800 py-1">
              <span><span className={c.ok === true ? 'text-bull' : c.ok === false ? 'text-bear' : 'text-ink-500'}>{c.ok === true ? '✓' : c.ok === false ? '✕' : '…'}</span> {t('chk.' + c.id)}</span>
              <span className="num text-end text-xs text-ink-300">{c.value ?? '—'} <span className="text-ink-500">({c.target})</span></span>
            </li>
          ))}</ul>
          {s.status === 'awaiting_approval' && <p className="mt-2 rounded-lg bg-gold-500/10 px-3 py-2 text-xs text-gold-200">{t('lab.awaiting')}</p>}
          {adminConfigured && admin.token && (s.status === 'awaiting_approval' || s.status === 'retired') && (
            <div className="mt-2 flex items-center gap-2">
              {s.status === 'awaiting_approval' && <button type="button" className={btnCls.gold} onClick={() => act('approve')}>{t('lab.approve')}</button>}
              {s.status === 'retired' && <button type="button" className={btnCls.ghost} onClick={() => act('rollback')}>{t('lab.rollback')}</button>}
              {msg && <span className="text-xs text-ink-300">{msg}</span>}
            </div>
          )}
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold text-gold-300">{t('lab.curve')}</h3>
          <SegCurve points={s.curve} /><Legend />
          <h3 className="mb-1 mt-3 text-xs font-semibold text-gold-300">{t('lab.uncertainty')}</h3>
          <p className="text-xs text-ink-300">{t('lab.uncText', { lo: pct(s.test.winCI[0]), hi: pct(s.test.winCI[1]), p: fmt(s.train.p, 3), ne: s.oos.nEff, ac: fmt(s.oos.autocorr, 2), of: s.overfit == null ? '—' : fmt(s.overfit, 2), fdr: s.fdr ? t('sys.yes') : t('sys.no') })}</p>
        </div>
      </div>

      <h3 className="mb-2 mt-4 text-xs font-semibold text-gold-300">{t('lab.segments')}</h3>
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-xs">
        <thead className="text-ink-400"><tr className="border-b border-ink-700"><th className="py-1 text-start" /><th className="text-end">{t('lab.col.n')}</th><th className="text-end">{t('lab.col.win')}</th><th className="text-end">{t('lab.col.exp')}</th><th className="text-end">PF</th><th className="text-end">R</th><th className="text-end">$/oz</th><th className="text-end">{t('lab.col.dd')}</th><th className="text-end">{t('lab.col.streak')}</th><th className="text-end">TP/SL/⌛</th></tr></thead>
        <tbody className="num">{seg('lab.seg.train', s.train)}{seg('lab.seg.val', s.val)}{seg('lab.seg.test', s.test)}{seg('lab.seg.all', s.all)}</tbody>
      </table></div>
      <p className="mt-1 text-[11px] text-ink-400">{t('lab.avgLine', { w: sgn(s.all.avgWinR), l: sgn(s.all.avgLossR), w$: sgn(s.all.avgWin$), l$: sgn(s.all.avgLoss$) })}</p>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div>
          <h3 className="mb-2 text-xs font-semibold text-gold-300">{t('lab.wf')} · {s.wf.positive}/{s.wf.total}</h3>
          <div className="flex h-24 items-end gap-1" dir="ltr">{s.wf.folds.map((f, i) => {
            const m = Math.max(0.05, ...s.wf.folds.map(x => Math.abs(x.exp)));
            return <div key={i} className="flex flex-1 flex-col items-center justify-end" title={`${f.exp}R · ${f.n}`}><div className={cx('w-full rounded-t', f.exp > 0 ? 'bg-bull/70' : 'bg-bear/70')} style={{ height: `${Math.abs(f.exp) / m * 80}%` }} /><span className="num mt-0.5 text-[9px] text-ink-400">{f.n}</span></div>;
          })}</div>
          <p className="mt-1 text-[10px] text-ink-500">{t('lab.wfNote')}</p>
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold text-gold-300">{t('lab.robust')} · {pct(s.robust.share)}</h3>
          <ul className="num space-y-0.5 text-xs">{s.robust.variants.map(v => <li key={v.label} className="flex justify-between"><span>{v.label}</span><span className={tone(v.exp)}>{sgn(v.exp, 3)} <span className="text-ink-500">· {v.n}</span></span></li>)}</ul>
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold text-gold-300">{t('lab.baseline')}</h3>
          <ul className="num space-y-0.5 text-xs">
            <li className="flex justify-between"><span className="font-sans">{t('lab.base.this')}</span><span className={tone(s.test.expectancy)}>{sgn(s.test.expectancy, 3)}</span></li>
            <li className="flex justify-between"><span className="font-sans">{t('lab.base.random')}</span><span className={tone(s.baseline.random)}>{sgn(s.baseline.random, 3)}</span></li>
            <li className="flex justify-between"><span className="font-sans">{t('lab.base.ema')}</span><span className={tone(s.baseline.ema)}>{sgn(s.baseline.ema, 3)}</span></li>
          </ul>
          <p className={cx('mt-1 text-xs', s.baseline.beats ? 'text-bull' : 'text-bear')}>{t(s.baseline.beats ? 'lab.base.beats' : 'lab.base.not')}</p>
        </div>
      </div>

      <h3 className="mb-2 mt-4 text-xs font-semibold text-gold-300">{t('lab.regimes')}</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{kinds.map(k => (
        <div key={k} className="rounded-lg border border-ink-800 p-2"><div className="mb-1 text-[11px] text-ink-400">{t('rg.' + k)}</div>
          <ul className="num space-y-0.5 text-xs">{s.regimes.filter(r => r.kind === k).map(r => <li key={r.value} className="flex justify-between gap-2"><span className="font-sans">{t(`rg.${k}.${r.value}`)}</span><span><span className={tone(r.exp)}>{sgn(r.exp, 2)}</span> <span className="text-ink-500">· {pct(r.winRate)} · {r.n}</span></span></li>)}</ul></div>
      ))}</div>
      <p className="mt-1 text-[10px] text-ink-500">{t('lab.regimeNote')}</p>

      <h3 className="mb-2 mt-4 text-xs font-semibold text-gold-300">{t('lab.forward')}</h3>
      {s.forward.n || s.forward.open ? <>
        <p className="mb-2 text-xs text-ink-300">{t('lab.fwdLine', { n: s.forward.n, w: pct(s.forward.winRate), e: sgn(s.forward.exp, 3), r: sgn(s.forward.netR, 1) })}{s.forward.open && ` · ${t('lab.fwdOpen')}`}</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-xs"><tbody className="num">{s.forward.trades.map((x, i) => <tr key={i} className="border-b border-ink-800"><td className="py-1">{fmtTime(x.entryTime, lang, true)}</td><td>{x.dir === 1 ? 'LONG' : 'SHORT'}</td><td className="text-end">{fmt(x.entry)}</td><td className="text-end">{fmt(x.exit)}</td><td className="text-end font-sans">{x.result ? t(x.result === 'timeout' ? ((x.r ?? 0) > 0 ? 'fc.res.win' : 'fc.res.loss') : 'td.cr.' + x.result) : ''}</td><td className={cx('text-end', tone(x.r))}>{sgn(x.r)}R</td></tr>)}</tbody></table></div>
      </> : <p className="text-xs text-ink-400">{['forward', 'awaiting_approval', 'active'].includes(s.status) ? t('lab.fwdWaiting') : t('lab.fwdNotYet')}</p>}
    </Card>
  );
}
