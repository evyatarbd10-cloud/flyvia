/* AI Learning Center — מה המערכת בדקה, מה למדה, ואיפה היא עומדת מול היעד. כל מספר מחושב בשרת מנתונים אמיתיים */
import { useState } from 'react';
import type { Msg } from '../../shared/types';
import { fmt, fmtTime, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, cx } from '../components/ui';
import { ModeBanner } from './Lab';
import { ComboLabel, Kpi, StatusBadge, comboText, pct, sgn, tone } from './research/common';

const DATASETS = ['trades', 'indicators', 'lessons', 'strategies', 'combinations', 'versions', 'stats'] as const;

export function LearningPage({ go }: { go: (p: 'lab') => void }) {
  const { t, tm, lang } = useI18n();
  const { data: s } = useResource<any>('/api/research/summary', ['research', 'outcome']);
  if (!s) return <Empty>{t('common.loading')}</Empty>;
  const target = s.criteria.minWinRate;
  const best = s.bestOos;
  const progress = best ? Math.min(1, (best.winRate ?? 0) / target) : 0;

  return (
    <div className="space-y-4">
      <ModeBanner active={s.active} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label={t('lc.k.trades')} value={s.counts.tradesAnalyzed} sub={t('lc.k.tradesSub', { n: s.counts.liveClosed })} />
        <Kpi label={t('lc.k.strategies')} value={s.counts.strategies} sub={t('lc.k.strategiesSub')} />
        <Kpi label={t('lc.k.combos')} value={s.counts.combos} sub={t('lc.k.combosSub', { b: s.counts.backtests, m: s.counts.indicators })} />
        <Kpi label={t('lc.k.liveWin')} value={pct(s.live.winRate)} sub={s.live.n ? t('lc.k.liveSub', { n: s.live.n, e: sgn(s.live.exp, 3) }) : t('lc.k.noLive')} cls={tone(s.live.exp)} />
        <Kpi label={t('lc.k.oosWin')} value={best ? pct(best.winRate) : '—'} sub={best ? t('lc.k.oosSub', { n: best.n, lo: pct(best.winCI[0]), hi: pct(best.winCI[1]) }) : t('lc.k.noOos')} />
        <Kpi label={t('lc.k.runs')} value={s.counts.runs} sub={s.running ? `⏳ ${t('lab.phase.' + (s.progress?.phase || 'collect'))}` : s.nextRunAt ? t('lab.k.next', { t: fmtTime(s.nextRunAt, lang, true) }) : ''} />
      </div>

      <Card title={t('lc.progress', { v: Math.round(target * 100) })}>
        <div className="mb-2 h-3 overflow-hidden rounded-full bg-ink-700"><div className={cx('h-full rounded-full', progress >= 1 ? 'bg-bull' : 'bg-gold-500')} style={{ width: `${progress * 100}%` }} /></div>
        {best
          ? <p className="text-sm text-ink-200">{t('lc.progressText', { w: pct(best.winRate), t: Math.round(target * 100), n: best.n, lo: pct(best.winCI[0]), hi: pct(best.winCI[1]), e: sgn(best.exp, 3), pf: best.pf == null ? '∞' : fmt(best.pf) })} <button type="button" className="text-gold-300 underline" onClick={() => go('lab')}>v{best.version} <ComboLabel k={best.key} /></button></p>
          : <p className="text-sm text-ink-300">{t('lc.noProgress')}</p>}
        <p className="mt-2 text-[11px] text-ink-400">{t('lc.progressNote', { t: Math.round(target * 100) })}</p>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('lc.conclusions')}>
          {s.conclusions.length ? <ul className="space-y-1.5 text-sm text-ink-200">{s.conclusions.map((c: Msg, i: number) => <li key={i}>• <MsgText m={c} /></li>)}</ul> : <Empty>{t('lab.noRuns')}</Empty>}
          {s.hypotheses.length > 0 && <>
            <h3 className="mb-1 mt-3 text-xs font-semibold text-gold-300">{t('lc.hypotheses')}</h3>
            <ul className="space-y-1 text-sm">{s.hypotheses.map((h: any) => <li key={h.id} className="text-ink-200">{h.status === 'tested' ? '🧪' : '💡'} <MsgText m={h.text} />{h.result && <span className="text-ink-400"> — <MsgText m={h.result} /></span>}</li>)}</ul>
          </>}
          <p className="mt-3 text-[11px] text-ink-500">{t('lc.causality')}</p>
        </Card>

        <Card title={t('lc.methods')}>
          <p className="mb-2 text-[11px] text-ink-400">{t('lc.methodsNote')}</p>
          {s.methodLift.length ? <MethodBars rows={s.methodLift} /> : <Empty>{t('lab.noRuns')}</Empty>}
          <p className="mt-2 text-[11px] text-ink-500">{t('lc.newsNA')}</p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('lc.top')}>
          {s.top.length ? <ul className="space-y-2">{s.top.map((x: any) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-800 pb-2 text-sm">
              <span className="flex flex-wrap items-center gap-2"><b className="num text-gold-300">{x.score}</b> v{x.version} <ComboLabel k={x.key} /> <span className="text-xs text-ink-400">{x.def.tf}</span></span>
              <span className="flex items-center gap-2 text-xs"><span className="num">{pct(x.test.winRate)} · <span className={tone(x.test.expectancy)}>{sgn(x.test.expectancy, 3)}R</span> · n={x.test.n}</span><StatusBadge s={x.status} /></span>
            </li>
          ))}</ul> : <Empty>{t('lc.noTop')}</Empty>}
        </Card>
        <Card title={t('lc.rejected')}>
          {s.rejected.rows.length ? (
            <div className="max-h-80 overflow-y-auto"><table className="w-full text-xs"><tbody>{s.rejected.rows.map((r: any, i: number) => (
              <tr key={i} className="border-b border-ink-800"><td className="py-1"><ComboLabel k={r.key} /></td><td className="num text-end text-ink-400">{r.tf}</td><td className={cx('num text-end', tone(r.trainExp))}>{sgn(r.trainExp, 3)}</td><td className="text-end text-ink-400">{t(r.reason || 'rs.trainNeg')}</td></tr>
            ))}</tbody></table></div>
          ) : <Empty>{t('lab.noRuns')}</Empty>}
          <p className="mt-2 text-[11px] text-ink-500">{t('lc.rejectedNote')}</p>
        </Card>
      </div>

      <Card title={t('lc.versions')}>
        {s.versions.length >= 1 ? <VersionsChart rows={s.versions} target={s.criteria.minWinRate} /> : <Empty>{t('lab.noRuns')}</Empty>}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('lc.lessons')}>
          {s.lessons.length ? <ul className="space-y-2 text-sm">{s.lessons.map((l: any) => (
            <li key={l.forecastId} className="border-b border-ink-800 pb-2">
              <div className="flex justify-between text-xs"><span className="num text-ink-400">{fmtTime(l.at, lang, true)}</span><span className={cx('num', tone(l.pnlR))}>{t(l.result === 'expired' ? (l.pnlR > 0 ? 'fc.res.win' : 'fc.res.loss') : 'fc.res.' + l.result)} {sgn(l.pnlR)}R</span></div>
              <div className="text-ink-200">{l.notes.slice(0, 3).map((n: Msg) => tm(n)).join(' · ') || t('lc.noNotes')}</div>
            </li>
          ))}</ul> : <Empty>{t('lc.noLessons')}</Empty>}
        </Card>
        <Card title={t('lc.log')}>
          {s.log.length ? <ul className="max-h-96 space-y-1 overflow-y-auto text-xs">{s.log.map((e: any, i: number) => <li key={i} className="flex gap-2 border-b border-ink-800 py-1"><span className="num shrink-0 text-ink-500">{fmtTime(e.at, lang, true)}</span><span className="text-ink-200"><MsgText m={e.text} /></span></li>)}</ul> : <Empty>{t('lab.noRuns')}</Empty>}
        </Card>
      </div>

      <ExportCard />

      <Card title={t('lc.settings')}>
        <ul className="grid gap-1 text-xs text-ink-300 sm:grid-cols-2">
          <li>• {t('lc.set.budget', { n: s.budget })}</li><li>• {t('lc.set.interval', { h: s.intervalH })}</li>
          <li>• {t('lc.set.costs', { c: fmt(s.costPerTrade) })}</li><li>• {t('lc.set.ai')}</li>
          <li>• {t('lc.set.persist', { t: s.persistence })}</li><li>• {t('lc.set.env')}</li>
        </ul>
      </Card>
    </div>
  );
}

/** מסקנה: שם שילוב (k) ושם שיטה (m) מוצגים בשפת הממשק */
function MsgText({ m }: { m: Msg }) {
  const { t, tm } = useI18n();
  const p = { ...m.p };
  if (typeof p.k === 'string') p.k = comboText(p.k, t);
  if (typeof p.key === 'string') p.key = comboText(p.key, t);
  if (typeof p.st === 'string') p.st = t('st2.' + p.st);
  if (typeof p.m === 'string') p.m = t('rm.' + p.m);
  if (typeof p.v === 'string') p.v = t(p.v);
  return <>{tm({ ...m, p })}</>;
}

function MethodBars({ rows }: { rows: { method: string; n: number; withExp: number; withoutExp: number; lift: number }[] }) {
  const { t } = useI18n();
  const m = Math.max(0.01, ...rows.map(r => Math.abs(r.lift)));
  return (
    <ul className="space-y-1">{rows.map(r => (
      <li key={r.method} className="grid grid-cols-[110px_1fr_70px] items-center gap-2 text-xs">
        <span className="truncate text-ink-200">{t('rm.' + r.method)}</span>
        <div className="relative h-3 rounded bg-ink-800" dir="ltr"><div className="absolute inset-y-0 left-1/2 w-px bg-ink-600" />
          <div className={cx('absolute inset-y-0 rounded', r.lift >= 0 ? 'left-1/2 bg-bull/70' : 'right-1/2 bg-bear/70')} style={{ width: `${Math.abs(r.lift) / m * 50}%` }} /></div>
        <span className={cx('num text-end', tone(r.lift))}>{sgn(r.lift, 3)} <span className="text-ink-500">({r.n})</span></span>
      </li>
    ))}</ul>
  );
}

function VersionsChart({ rows, target = 0.7 }: { target?: number; rows: { version: number; key: string; tf: string; status: string; testExp: number; testWin: number | null; trainExp: number }[] }) {
  const { t } = useI18n();
  const W = 640, H = 180, pad = 24;
  const ex = rows.flatMap(r => [r.testExp, r.trainExp]), lo = Math.min(0, ...ex), hi = Math.max(0.05, ...ex);
  const x = (i: number) => pad + (rows.length === 1 ? 0.5 : i / (rows.length - 1)) * (W - 2 * pad), y = (v: number) => pad / 2 + (hi - v) / (hi - lo || 1) * (H - pad * 1.5);
  const yw = (v: number) => pad / 2 + (1 - v) * (H - pad * 1.5);
  const path = (f: (r: typeof rows[number]) => number | null, sc: (v: number) => number) => rows.map((r, i) => f(r) == null ? '' : `${i ? 'L' : 'M'}${x(i)},${sc(f(r)!)}`).join(' ');
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" style={{ direction: 'ltr' }}>
        <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="#334155" strokeDasharray="3 3" />
        <line x1={pad} x2={W - pad} y1={yw(target)} y2={yw(target)} stroke="#d4af37" strokeOpacity={0.35} strokeDasharray="6 4" />
        <path d={path(r => r.trainExp, y)} fill="none" stroke="#94a3b8" strokeWidth={1.2} />
        <path d={path(r => r.testExp, y)} fill="none" stroke="#22c55e" strokeWidth={1.8} />
        <path d={path(r => r.testWin, yw)} fill="none" stroke="#d4af37" strokeWidth={1.2} strokeDasharray="4 3" />
        {rows.map((r, i) => <g key={r.version}><circle cx={x(i)} cy={y(r.testExp)} r={3} fill="#22c55e" /><text x={x(i)} y={H - 2} fontSize="9" textAnchor="middle" fill="#94a3b8">v{r.version}</text></g>)}
      </svg>
      <div className="flex flex-wrap gap-3 text-[11px] text-ink-400">
        <span><i className="inline-block h-0.5 w-4 bg-[#94a3b8] align-middle" /> {t('lc.v.train')}</span><span><i className="inline-block h-0.5 w-4 bg-bull align-middle" /> {t('lc.v.test')}</span><span><i className="inline-block h-0.5 w-4 bg-gold-500 align-middle" /> {t('lc.v.win', { t: Math.round(target * 100) })}</span>
      </div>
    </div>
  );
}

function ExportCard() {
  const { t } = useI18n();
  const [ds, setDs] = useState<(typeof DATASETS)[number] | 'all'>('trades');
  const href = (f: string) => `/api/export?dataset=${ds}&format=${f}`;
  const a = 'inline-flex min-h-[36px] items-center rounded-lg border border-ink-600 px-3 text-xs font-semibold text-ink-200 hover:border-gold-600 hover:text-gold-300';
  return (
    <Card title={t('lc.export')}>
      <div className="mb-3 flex flex-wrap gap-1.5">{[...DATASETS, 'all' as const].map(d => <button key={d} type="button" onClick={() => setDs(d)} className={cx('min-h-[32px] rounded-lg px-3 text-xs', ds === d ? 'bg-gold-500/15 text-gold-300 ring-1 ring-gold-600/40' : 'bg-ink-800 text-ink-300')}>{t('ex.' + d)}</button>)}</div>
      <div className="flex flex-wrap gap-2">
        <a className={a} href={href('xlsx')} download>Excel (.xlsx)</a>
        {ds !== 'all' && <a className={a} href={href('csv')} download>CSV</a>}
        <a className={a} href={href('json')} download>JSON</a>
      </div>
      <p className="mt-2 text-[11px] text-ink-400">{t('lc.exportNote')}</p>
    </Card>
  );
}
