import { useState } from 'react';
import type { TF } from '../../shared/types';
import { fmt, fmtTime, useAnalysis, useCandles } from '../api';
import { useI18n } from '../i18n';
import { ALL_LAYERS, CandleChart, type Layer } from '../components/CandleChart';
import { Card, Empty, LayerToggles, Price, StateBadge, TfSelect, cx } from '../components/ui';

export function AnalysisPage() {
  const { t, tm, lang } = useI18n();
  const [tf, setTf] = useState<TF>('1h');
  const [layers, setLayers] = useState<Set<Layer>>(new Set(ALL_LAYERS.filter(l => l !== 'swings')));
  const candles = useCandles(tf);
  const a = useAnalysis(tf);

  return (
    <div className="space-y-4">
      <Card title={`${t('nav.analysis')} · ${t('tf.' + tf)}`} right={<TfSelect value={tf} onChange={setTf} />}>
        <div className="mb-3"><LayerToggles layers={layers} onChange={setLayers} /></div>
        {candles.length ? <CandleChart candles={candles} analysis={a} layers={layers} height={520} /> : <Empty>{t('common.loading')}</Empty>}
        {a && <div className="mt-2 text-[11px] text-ink-400">{t('dash.analysisAt')}: <span className="num">{fmtTime(a.time, lang, true)}</span> · ATR <span className="num">{fmt(a.atr)}</span></div>}
      </Card>

      {!a ? <Empty>{t('common.loading')}</Empty> : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          <Card title={t('an.state')} right={<StateBadge state={a.state} />}>
            <ul className="space-y-1.5 text-sm text-ink-200">{a.stateReasons.map((r, i) => <li key={i}>• {tm(r)}</li>)}</ul>
          </Card>

          <Card title={t('an.structure')}>
            <p className="mb-2 text-xs text-ink-400">{t('an.bos')}<br />{t('an.choch')}</p>
            {a.structure.length ? (
              <ul className="space-y-1 text-sm">
                {a.structure.slice(-6).reverse().map(e => (
                  <li key={e.time + e.type} className="flex items-center justify-between rounded-lg bg-ink-800/60 px-3 py-1.5">
                    <span className={cx('font-bold', e.type === 'CHoCH' ? 'text-gold-400' : e.dir === 1 ? 'text-bull' : 'text-bear')}>{e.type} {e.dir === 1 ? '▲' : '▼'}</span>
                    <span className="num text-ink-300">{fmt(e.level)} · {fmtTime(e.time, lang, true)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>

          <Card title={t('an.levels')}>
            {a.levels.length ? (
              <ul className="space-y-1 text-sm">
                {a.levels.slice().sort((x, y) => y.price - x.price).map(l => (
                  <li key={l.price} className="flex items-center justify-between rounded-lg bg-ink-800/60 px-3 py-1.5">
                    <span className={l.kind === 'resistance' ? 'text-bear' : 'text-bull'}>{t('lvl.' + l.kind)} · <span className="text-xs text-ink-400">{t('lvl.touches', { n: l.touches })}</span></span>
                    <Price v={l.price} />
                  </li>
                ))}
              </ul>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>

          <Card title={t('an.zones')} className="lg:col-span-2 2xl:col-span-2">
            {a.zones.length ? (
              <ul className="grid gap-2 md:grid-cols-2">
                {a.zones.slice().sort((x, y) => y.top - x.top).map(z => (
                  <li key={z.id} className="rounded-xl border border-ink-700 bg-ink-800/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className={cx('font-bold', z.type === 'liquidity' ? 'text-gold-400' : z.dir === 1 ? 'text-bull' : 'text-bear')}>{z.label} {z.type !== 'liquidity' && (z.dir === 1 ? '▲' : '▼')}</span>
                      <span className="num text-xs text-ink-300">{fmt(z.bottom)} – {fmt(z.top)} · {t('an.state.' + z.state)}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-300">{z.type === 'liquidity' ? t('an.liq.' + z.label) : t(`an.${z.type}.${z.dir}`)}</p>
                  </li>
                ))}
              </ul>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>

          <Card title={t('an.fib')}>
            {a.fib ? (
              <>
                <p className="mb-2 text-xs text-ink-400">{t('an.fibx', { from: fmt(a.fib.from), to: fmt(a.fib.to) })}</p>
                <ul className="space-y-1 text-sm">
                  {a.fib.levels.map(f => (
                    <li key={f.r} className={cx('flex justify-between rounded px-2 py-1', (f.r === 0.5 || f.r === 0.618) && 'bg-gold-500/10 text-gold-300')}>
                      <span className="num">{f.r}</span><Price v={f.price} />
                    </li>
                  ))}
                </ul>
              </>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>

          <Card title={t('an.patterns')}>
            {a.patterns.length ? (
              <ul className="space-y-2 text-sm">
                {a.patterns.slice().reverse().map(p => (
                  <li key={p.time + p.name} className="rounded-lg bg-ink-800/60 px-3 py-2">
                    <div className="flex justify-between">
                      <span className={cx('font-semibold', p.dir === 1 ? 'text-bull' : p.dir === -1 ? 'text-bear' : 'text-ink-200')}>{t('pat.' + p.name)}</span>
                      <span className="num text-xs text-ink-400">{fmtTime(p.time, lang, true)}</span>
                    </div>
                    <p className="text-xs text-ink-400">{t('patx.' + p.name)}</p>
                  </li>
                ))}
              </ul>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>

          <Card title={t('an.breakouts')}>
            {a.breakouts.length ? (
              <ul className="space-y-1 text-sm">
                {a.breakouts.slice().reverse().map(b => (
                  <li key={b.time + '' + b.level} className="flex items-center justify-between rounded-lg bg-ink-800/60 px-3 py-1.5">
                    <span className={b.kind === 'false' ? 'text-amber-400' : b.dir === 1 ? 'text-bull' : 'text-bear'}>{t('an.bo.' + b.kind)} {b.dir === 1 ? '▲' : '▼'}</span>
                    <span className="num text-xs text-ink-300">{fmt(b.level)} · {fmtTime(b.time, lang, true)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty>{t('an.none')}</Empty>}
          </Card>
        </div>
      )}
    </div>
  );
}
