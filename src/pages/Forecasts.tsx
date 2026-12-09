import { LadderTable } from '../components/LadderTable';
import type { Ladder } from '../../shared/report';
import { TpLadder } from '../components/TpLadder';
import type { Forecast, Horizon } from '../../shared/types';
import { HORIZONS } from '../../shared/types';
import type { Signal } from '../../shared/report';
import { fmt, fmtTime, useForecasts, useResource, useStatus } from '../api';
import { useI18n } from '../i18n';
import { Card, DirBadge, Empty, QualityBar, btnCls, cx } from '../components/ui';
import { useCallback, useState } from 'react';
import { TradeModal } from '../components/TradeModal';
import { ModeBanner } from './Lab';

interface Hist { stats: { horizon: Horizon | 'pick'; total: number; resolved: number; tp: number; sl: number; ladder: Ladder; winRate: number | null; avgR: number | null; reliable: boolean }[]; items: Signal[] }

/** מרחק מנקודת הכניסה — עובר נכון לברוקר גם כשהמחיר המוחלט שונה */
export const distFromEntry = (f: Forecast, level: number | null) => f.entry && level != null ? Math.abs(level - (f.entry[0] + f.entry[1]) / 2) : null;

/** מה צריך לקרות כדי שיופיע איתות — נגזר מסיבות ה-WAIT שהמנוע שמר, בלי לשנות את התחזית */
function waitTriggers(f: Forecast) {
  const lean = f.score >= 0.1 ? 1 : f.score <= -0.1 ? -1 : 0;
  const dir = lean === 1 ? 'LONG' : 'SHORT';
  const out: { key: string; p?: Record<string, string | number> }[] = [];
  for (const w of f.waitReasons) {
    if (w.key === 'w.noRoom' && lean) out.push({ key: lean === 1 ? 'fc.trg.above' : 'fc.trg.below', p: { dir, tf: f.tf, lvl: fmt(Number(w.p?.lvl)) } });
    else if (w.key === 'w.htf' && lean) out.push({ key: 'fc.trg.htf', p: { dir, htf: f.htf } });
    else if (w.key === 'w.overbought' || w.key === 'w.oversold') out.push({ key: 'fc.trg.rsi', p: { dir } });
    else if (w.key === 'w.weak' || w.key === 'w.mixed') out.push({ key: 'fc.trg.score', p: { s: fmt(Math.abs(f.score), 2), q: f.quality } });
  }
  return { lean, items: out.filter((x, i) => out.findIndex(y => y.key === x.key) === i) };
}

function ForecastCard({ f, onTrade, proxy }: { f: Forecast; onTrade: (f: Forecast) => void; proxy: boolean }) {
  const { t, tm, lang } = useI18n();
  const dSl = distFromEntry(f, f.sl), dTp = distFromEntry(f, f.tp);
  const below = f.direction === 'LONG';
  const wait = f.direction === 'WAIT' && f.factors.length > 0 ? waitTriggers(f) : null;
  return (
    <Card title={<span className="flex items-center gap-2">{t('h.' + f.horizon)} <span className="text-[11px] font-normal text-ink-400">{t('fc.basedOn', { tf: f.tf, htf: f.htf })}</span></span>} right={<DirBadge dir={f.direction} size="lg" />}>
      {f.direction !== 'WAIT' && (
        <div className={cx('mb-3 grid grid-cols-2 gap-2', f.tps ? 'sm:grid-cols-3' : 'sm:grid-cols-4')}>
          <div className="rounded-xl bg-ink-800/70 p-2.5"><div className="text-[11px] text-ink-400">{t('fc.entry')}</div>
            {proxy ? <div className="text-sm font-semibold">{t('fc.atMarket')}</div> : <div className="num font-semibold">{fmt(f.entry![0])}–{fmt(f.entry![1])}</div>}
            {proxy && <div className="num text-[10px] text-ink-500 line-through decoration-ink-600">{fmt(f.entry![0])}–{fmt(f.entry![1])}</div>}</div>
          <div className="rounded-xl bg-bear/10 p-2.5"><div className="text-[11px] text-ink-400">{t('fc.sl')}</div>
            <div className={cx('font-semibold text-bear', proxy ? 'text-sm' : 'num')}>{proxy ? t(below ? 'fc.distBelow' : 'fc.distAbove', { d: fmt(dSl) }) : fmt(f.sl)}</div>
            <div className="text-[10px] text-ink-400">{proxy ? <span className="num line-through decoration-ink-600">{fmt(f.sl)}</span> : t(below ? 'fc.distBelow' : 'fc.distAbove', { d: fmt(dSl) })}</div></div>
          {!f.tps && <div className="rounded-xl bg-bull/10 p-2.5"><div className="text-[11px] text-ink-400">{t('fc.tp')}</div>
            <div className={cx('font-semibold text-bull', proxy ? 'text-sm' : 'num')}>{proxy ? t(below ? 'fc.distAbove' : 'fc.distBelow', { d: fmt(dTp) }) : fmt(f.tp)}</div>
            <div className="text-[10px] text-ink-400">{proxy ? <span className="num line-through decoration-ink-600">{fmt(f.tp)}</span> : t(below ? 'fc.distAbove' : 'fc.distBelow', { d: fmt(dTp) })}</div></div>}
          <div className="rounded-xl bg-ink-800/70 p-2.5"><div className="text-[11px] text-ink-400">{t(f.tps ? 'tp3.rr' : 'fc.rr')}</div><div className="num font-semibold">1 : {fmt(f.rr, 2)}</div></div>
        </div>
      )}
      {f.direction !== 'WAIT' && f.tps && <div className="mb-3"><TpLadder tps={f.tps} base={(f.entry![0] + f.entry![1]) / 2} long={below} proxy={proxy} beAt={2} /></div>}
      {f.direction !== 'WAIT' && f.paused && <p className="mb-3 rounded-lg border border-gold-500/40 bg-gold-500/15 px-3 py-2 text-xs font-medium text-gold-100">⏸ {tm(f.paused)}</p>}
      {f.direction !== 'WAIT' && proxy && <p className="mb-3 rounded-lg border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs text-gold-200">{t('fc.proxyNote')}</p>}
      {f.stf && f.direction !== 'WAIT' && (
        <a href="#filter" className={cx('mb-3 block rounded-lg border px-3 py-2 text-xs', f.stf.decision === 'APPROVED' ? 'border-bull/30 bg-bull/10 text-bull' : f.stf.decision === 'WAITING' ? 'border-gold-500/30 bg-gold-500/10 text-gold-200' : 'border-bear/30 bg-bear/10 text-bear')}>
          🛡 {t('fc.stf', { d: t('dc.' + f.stf.decision), s: f.stf.score })}{f.stf.decision !== 'APPROVED' && [...f.stf.fails, ...f.stf.waits].length ? ' — ' + [...f.stf.fails, ...f.stf.waits].map(x => t('ck.' + x)).join(', ') : ''}
        </a>
      )}

      {f.factors.length > 0 && (
        <div className="mb-3">
          <div className="mb-1 flex justify-between text-xs text-ink-300"><span>{t(wait ? 'fc.agreement' : 'fc.quality')}</span></div>
          <QualityBar value={f.quality} muted={!!wait} />
          <p className="mt-1 text-[11px] text-ink-400">{t(wait ? 'fc.agreementNote' : 'fc.qualityNote')}</p>
        </div>
      )}
      <p className="mb-3 rounded-lg bg-ink-800/50 px-3 py-2 text-[11px] text-ink-400"><b className="text-ink-300">{t('fc.prob')}:</b> {t('fc.probNone')}</p>

      {f.direction === 'WAIT' && (
        <div className="mb-3">
          <h3 className="mb-1 text-xs font-semibold text-gold-300">{t('fc.waitWhy')}</h3>
          <ul className="space-y-1 text-sm text-ink-200">{f.waitReasons.map((w, i) => <li key={i}>• {tm(w)}</li>)}</ul>
        </div>
      )}
      {wait && (
        <div className="mb-3 rounded-lg border border-ink-700 bg-ink-800/50 px-3 py-2 text-sm">
          <div className="mb-1 text-xs">
            <span className="text-ink-400">{t('fc.lean')}: </span>
            {wait.lean ? <b className={wait.lean === 1 ? 'text-bull' : 'text-bear'}>{wait.lean === 1 ? 'LONG ▲' : 'SHORT ▼'}</b> : <b className="text-ink-300">{t('fc.leanNone')}</b>}
          </div>
          {wait.items.length > 0 && <>
            <div className="text-xs font-semibold text-gold-300">{t('fc.trg.title')}</div>
            <ul className="mt-1 space-y-0.5 text-ink-200">{wait.items.map(x => <li key={x.key}>→ {t(x.key, x.p)}</li>)}</ul>
            <p className="mt-1 text-[10px] text-ink-500">{t('fc.trg.note')}</p>
          </>}
        </div>
      )}

      {f.factors.length > 0 && (
        <details className="group mb-3" open={f.direction !== 'WAIT'}>
          <summary className="cursor-pointer text-xs font-semibold text-gold-300">{t('fc.why')}</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {f.factors.map(x => (
              <li key={x.key} className="flex gap-2">
                <span className={cx('w-4 text-center', x.score > 0.15 ? 'text-bull' : x.score < -0.15 ? 'text-bear' : 'text-ink-500')}>{x.score > 0.15 ? '▲' : x.score < -0.15 ? '▼' : '•'}</span>
                <span className="flex-1 text-ink-200">{tm({ key: x.key, p: x.p }, x.score)}</span>
                <span className="num text-[10px] text-ink-500">×{x.weight}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {f.alternative && <div className="mb-2 text-sm"><b className="text-xs text-gold-300">{t('fc.alt')}: </b><span className="text-ink-200">{tm(f.alternative)}</span></div>}
      {f.invalidation.length > 0 && (
        <div className="text-sm"><b className="text-xs text-gold-300">{t('fc.invalid')}:</b>
          <ul className="mt-1 space-y-0.5 text-ink-300">{f.invalidation.map((m, i) => <li key={i}>✕ {tm(m)}</li>)}</ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-400">
        <span>{t('fc.dataTime')}<span className="num">{fmtTime(f.time, lang, true)}</span> · <span className="num">{fmt(f.price)}</span></span>
        {f.direction !== 'WAIT' && <button type="button" className={btnCls.ghost} onClick={() => onTrade(f)}>{t('fc.useInDemo')}</button>}
      </div>
    </Card>
  );
}

/** עסקאות היום שעוד פתוחות — מוצגות מעל התחזיות */
function PickCard({ s, proxy }: { s: Signal; proxy: boolean }) {
  const { t, tm, lang } = useI18n();
  const below = s.direction === 'LONG';
  const dSl = Math.abs(s.price - s.sl), dTp = Math.abs(s.tp - s.price);
  return (
    <Card className="ring-1 ring-gold-500/40" title={<span className="flex items-center gap-2">⭐ {t('pick.title')} <span className="text-[11px] font-normal text-ink-400">{t('h.' + s.horizon)} · <span className="num">{fmtTime(s.createdAt, lang, true)}</span></span></span>} right={<DirBadge dir={s.direction} size="lg" />}>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-ink-800/70 p-2.5"><div className="text-[11px] text-ink-400">{t('demo.entry')}</div><div className="num font-semibold">{proxy ? t('fc.atMarket') : fmt(s.price)}</div></div>
        <div className="rounded-xl bg-bear/10 p-2.5"><div className="text-[11px] text-ink-400">SL</div><div className="num font-semibold text-bear">{proxy ? '' : fmt(s.sl)}</div><div className="text-[10px] text-ink-400">{t(below ? 'fc.distBelow' : 'fc.distAbove', { d: fmt(dSl) })}</div></div>
        {s.tps ? <div className="rounded-xl bg-ink-800/70 p-2.5"><div className="text-[11px] text-ink-400">{t('tp3.rr')}</div><div className="num font-semibold">1 : {fmt(s.rr, 2)}</div></div>
          : <div className="rounded-xl bg-bull/10 p-2.5"><div className="text-[11px] text-ink-400">TP</div><div className="num font-semibold text-bull">{proxy ? '' : fmt(s.tp)}</div><div className="text-[10px] text-ink-400">{t(below ? 'fc.distAbove' : 'fc.distBelow', { d: fmt(dTp) })}</div></div>}
      </div>
      {s.tps && <div className="mb-3"><TpLadder tps={s.tps} base={s.price} long={below} proxy={proxy} hits={s.outcome?.tpHits} beAt={s.beAt ?? 1} /></div>}
      {s.waitReasons?.length
        ? <div className="rounded-lg border border-gold-500/30 bg-gold-500/10 px-3 py-2 text-xs text-gold-100"><b>{t('pick.failed')}:</b><ul className="mt-1 space-y-0.5">{s.waitReasons.map((w, i) => <li key={i}>• {tm(w)}</li>)}</ul><p className="mt-1 text-gold-200/80">{t('pick.risk')}</p></div>
        : <p className="text-xs text-bull">{t('pick.allPassed')}</p>}
      <p className="mt-2 text-[11px] text-ink-400">{t('pick.why')}</p>
    </Card>
  );
}

export function ForecastsPage({ onTrade }: { onTrade: (f: Forecast) => void }) {
  const { t, lang } = useI18n();
  const fc = useForecasts();
  const { market, status } = useStatus();
  const proxy = !!market?.isProxy;
  const [open, setOpen] = useState<string | null>(null);
  const closeModal = useCallback(() => setOpen(null), []);
  const { data: hist } = useResource<Hist>('/api/forecasts/history?limit=100', ['outcome', 'forecasts']);
  return (
    <div className="space-y-4">
      <ModeBanner active={status?.research?.active ?? null} />
      <p className="-mt-2 text-[11px] text-ink-400">{t('mode.signalsNote')}</p>
      {hist?.items.filter(s => s.pick && !s.outcome).map(s => <PickCard key={s.id} s={s} proxy={proxy} />)}
      <div className="grid gap-4 xl:grid-cols-2">
        {HORIZONS.map(h => fc[h] ? <ForecastCard key={h} f={fc[h]!} onTrade={onTrade} proxy={proxy} /> : <Card key={h} title={t('h.' + h)}><Empty>{t('common.loading')}</Empty></Card>)}
      </div>

      <Card title={t('fc.perf')}>
        <p className="mb-3 text-xs text-ink-400">{t('fc.perfNote')}</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
              <th className="py-2 text-start">⏱</th><th className="text-end">{t('fc.total')}</th><th className="text-end">{t('fc.resolved')}</th><th className="text-end">{t('wk.wl')}</th><th className="text-end">{t('fc.win')}</th><th className="text-end">{t('fc.avgR')}</th>
            </tr></thead>
            <tbody className="num">
              {hist?.stats.map(s => (
                <tr key={s.horizon} className={cx('border-b border-ink-800', s.horizon === 'pick' && 'bg-gold-500/5')}>
                  <td className="py-2 font-sans">{s.horizon === 'pick' ? '⭐ ' + t('pick.short') : t('h.' + s.horizon)}</td><td className="text-end">{s.total}</td><td className="text-end">{s.resolved}</td>
                  <td className="text-end"><span className="text-bull">{s.tp}</span> / <span className="text-bear">{s.sl}</span></td>
                  <td className="text-end">{s.winRate == null ? '—' : `${Math.round(s.winRate * 100)}%`} {s.winRate != null && !s.reliable && <span className="font-sans text-[10px] text-ink-500">{t('fc.few')}</span>}</td>
                  <td className={cx('text-end', (s.avgR ?? 0) > 0 ? 'text-bull' : (s.avgR ?? 0) < 0 ? 'text-bear' : '')}>{s.avgR == null ? '—' : fmt(s.avgR)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={t('ld.title')}>
        <LadderTable rows={(hist?.stats ?? []).map(s => ({ label: s.horizon === 'pick' ? '⭐ ' + t('pick.short') : t('h.' + s.horizon), ladder: s.ladder, hl: s.horizon === 'pick' }))} />
      </Card>

      <Card title={t('fc.history')}>
        {hist?.items.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
                <th className="py-2 text-start">{t('demo.time')}</th><th className="text-start">⏱</th><th className="text-start">{t('demo.side')}</th><th className="text-end">{t('demo.entry')}</th><th className="text-end">SL</th><th className="text-end">TP</th><th className="text-end">{t('fc.quality')}</th><th className="text-end">{t('j.result')}</th>
              </tr></thead>
              <tbody className="num">
                {hist.items.map(f => (
                  <tr key={f.id} className="cursor-pointer border-b border-ink-800 hover:bg-ink-800/40" onClick={() => setOpen(f.id)}>
                    <td className="py-2">{fmtTime(f.createdAt, lang, true)}</td><td className="font-sans">{f.pick && '⭐ '}{t('h.' + f.horizon)}</td><td><DirBadge dir={f.direction} /></td>
                    <td className="text-end">{fmt(f.price)}</td><td className="text-end text-bear">{fmt(f.sl)}</td><td className="text-end text-bull">{f.tps ? <span className="text-xs">{f.tps.map(x => fmt(x)).join(' / ')}</span> : fmt(f.tp)}</td><td className="text-end">{f.quality}</td>
                    <td className="text-end font-sans">{f.outcome ? <span className={f.outcome.pnlR > 0 ? 'text-bull' : 'text-bear'}>{f.outcome.tpHits ? t('tp3.hits', { n: f.outcome.tpHits }) : t(f.outcome.result === 'expired' ? (f.outcome.pnlR > 0 ? 'fc.res.win' : 'fc.res.loss') : (f.outcome.result === 'tp' && f.outcome.tpHits === 0 ? 'fc.res.win' : 'fc.res.' + f.outcome.result))} <span className="num">({f.outcome.pnlR > 0 ? '+' : ''}{fmt(f.outcome.pnlR)}R)</span></span> : <span className="text-ink-400">{t('fc.res.open')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>{t('fc.noHistory')}</Empty>}
        {hist?.items.length ? <p className="mt-2 text-[11px] text-ink-400">{t('wk.clickRow')}</p> : null}
      </Card>
      <TradeModal id={open} onClose={closeModal} />
    </div>
  );
}
