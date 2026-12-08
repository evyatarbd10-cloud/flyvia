import { useMemo, useState } from 'react';
import type { TF } from '../../shared/types';
import { HORIZONS } from '../../shared/types';
import { fmt, fmtTime, useAnalysis, useCandles, useForecasts, useStatus, useTick } from '../api';
import { distFromEntry } from './Forecasts';
import { WeekCard } from './WeekCard';
import { ModeBanner } from './Lab';
import { useI18n } from '../i18n';
import { CandleChart, type Layer } from '../components/CandleChart';
import { Card, DirBadge, Empty, LayerToggles, Price, QualityBar, Stat, StateBadge, TfSelect, cx } from '../components/ui';

export function Dashboard({ go }: { go: (p: 'forecasts' | 'analysis' | 'weekly' | 'learning') => void }) {
  const { t, lang } = useI18n();
  const [tf, setTf] = useState<TF>(() => (localStorage.getItem('goldai.tf') as TF) || '15m');
  const [layers, setLayers] = useState<Set<Layer>>(new Set(['ema', 'sr', 'fvg', 'structure']));
  const candles = useCandles(tf);
  const daily = useCandles('1d');
  const analysis = useAnalysis(tf);
  const forecasts = useForecasts();
  const tick = useTick();
  const { market, status } = useStatus();
  const choose = (x: TF) => { setTf(x); localStorage.setItem('goldai.tf', x); };

  // נתוני היום מנר היום (מיושר לפי הספק — ב-OANDA היום מתחיל ב-17:00 ניו יורק)
  const day = useMemo(() => {
    if (daily.length < 2) return null;
    const today = daily[daily.length - 1], prev = daily[daily.length - 2];
    const price = tick?.mid ?? today.close;
    return { high: Math.max(today.high, price), low: Math.min(today.low, price), change: price - prev.close, pct: (price - prev.close) / prev.close * 100, price };
  }, [daily, tick]);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-4">
        <button type="button" className="block w-full text-start" onClick={() => go('learning')}><ModeBanner active={status?.research?.active ?? null} /></button>
        {/* מחיר ומצב */}
        <div className="grid gap-3 rounded-2xl border border-ink-700/80 bg-gradient-to-br from-ink-850 via-ink-900 to-ink-950 p-4 sm:grid-cols-[auto_1fr]">
          <div className="pe-6">
            <div className="text-xs text-ink-400">{market?.instrument ?? 'XAU/USD'}</div>
            <div className="num text-4xl font-extrabold tracking-tight text-ink-100 sm:text-5xl">{day ? fmt(day.price) : '—'}</div>
            {day && <div className={cx('num mt-1 text-sm font-semibold', day.change >= 0 ? 'text-bull' : 'text-bear')}>{day.change >= 0 ? '+' : ''}{fmt(day.change)} ({day.pct >= 0 ? '+' : ''}{day.pct.toFixed(2)}%)</div>}
            <div className="mt-2 text-[11px] text-ink-400">{t('price.updated')}: <span className="num">{fmtTime(tick?.time, lang)}</span></div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={t('price.high')} value={fmt(day?.high)} />
            <Stat label={t('price.low')} value={fmt(day?.low)} />
            <Stat label={t('price.spread')} value={market && !market.quotes ? <span className="text-sm text-ink-400">{t('price.noQuotes')}</span> : tick ? fmt(tick.ask - tick.bid) : '—'} />
            <div className="rounded-xl bg-ink-800/80 px-3 py-2.5">
              <div className="text-[11px] text-ink-400">{t('state.title')} · {t('tf.' + tf)}</div>
              <div className="mt-1">{analysis ? <StateBadge state={analysis.state} /> : '—'}</div>
            </div>
          </div>
        </div>

        {/* גרף */}
        <Card title={<span className="flex items-center gap-2">{market?.instrument ?? 'XAU/USD'} · {t('tf.' + tf)}</span>} right={<TfSelect value={tf} onChange={choose} />}>
          <div className="mb-3"><LayerToggles layers={layers} onChange={setLayers} /></div>
          {candles.length ? <CandleChart candles={candles} analysis={analysis} layers={layers} height={480} /> : <Empty>{t('common.loading')}</Empty>}
          {analysis && <div className="mt-2 text-[11px] text-ink-400">{t('dash.analysisAt')}: <span className="num">{fmtTime(analysis.time, lang, true)}</span></div>}
        </Card>

        {/* אינדיקטורים */}
        {analysis && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label={t('ind.rsi')} value={fmt(analysis.rsi, 1)} tone={analysis.rsi > 70 ? 'down' : analysis.rsi < 30 ? 'up' : undefined} />
            <Stat label={t('ind.macd')} value={fmt(analysis.macd.hist, 2)} tone={analysis.macd.hist >= 0 ? 'up' : 'down'} />
            <Stat label={t('ind.atr')} value={fmt(analysis.atr)} tone="gold" />
            <Stat label={t('ind.ema20')} value={fmt(analysis.ema.e20)} tone={analysis.price > analysis.ema.e20 ? 'up' : 'down'} />
            <Stat label={t('ind.ema50')} value={fmt(analysis.ema.e50)} tone={analysis.price > analysis.ema.e50 ? 'up' : 'down'} />
            <Stat label={t('ind.ema200')} value={fmt(analysis.ema.e200)} tone={analysis.ema.e200 == null ? undefined : analysis.price > analysis.ema.e200 ? 'up' : 'down'} />
          </div>
        )}
      </div>

      <div className="space-y-4">
        <WeekCard onOpen={() => go('weekly')} />
        <Card title={t('dash.forecasts')} right={<button type="button" className="text-xs text-gold-400 hover:underline" onClick={() => go('forecasts')}>{t('dash.allForecasts')}</button>}>
          <div className="space-y-2">
            {HORIZONS.map(h => {
              const f = forecasts[h];
              return (
                <button key={h} type="button" onClick={() => go('forecasts')} className="w-full rounded-xl bg-ink-800/70 p-3 text-start transition hover:bg-ink-800">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">{t('h.' + h)}</span>
                    {f ? <DirBadge dir={f.direction} /> : <span className="text-xs text-ink-400">—</span>}
                  </div>
                  {f && f.direction !== 'WAIT' && (
                    <div className="num mt-2 grid grid-cols-3 gap-1 text-[11px] text-ink-300">
                      <span>{t('fc.sl')}: <b className="text-bear">{market?.isProxy ? `${fmt(distFromEntry(f, f.sl))}$` : fmt(f.sl)}</b></span>
                      <span>{t('fc.tp')}: <b className="text-bull">{(f.tps ?? [f.tp]).map(x => market?.isProxy ? `${fmt(distFromEntry(f, x))}$` : fmt(x)).join(' / ')}</b></span>
                      <span>R:R <b className="text-ink-100">1:{fmt(f.rr, 1)}</b></span>
                    </div>
                  )}
                  {f && f.direction === 'WAIT' && f.waitReasons[0] && <div className="mt-1 line-clamp-1 text-[11px] text-ink-400">{t(f.waitReasons[0].key, f.waitReasons[0].p)}</div>}
                  {f && f.factors.length > 0 && <div className="mt-2"><QualityBar value={f.quality} /></div>}
                </button>
              );
            })}
          </div>
        </Card>

        <Card title={t('dash.levels')} right={<button type="button" className="text-xs text-gold-400 hover:underline" onClick={() => go('analysis')}>{t('nav.analysis')} ←</button>}>
          {analysis ? (
            <ul className="space-y-1.5 text-sm">
              {analysis.levels.filter(l => l.kind === 'resistance').slice().reverse().map(l => (
                <li key={'r' + l.price} className="flex justify-between"><span className="text-bear">{t('lvl.resistance')} <span className="text-[11px] text-ink-400">{t('lvl.touches', { n: l.touches })}</span></span><Price v={l.price} /></li>
              ))}
              <li className="my-1 flex justify-between border-y border-ink-700 py-1.5 font-bold text-gold-300"><span>▶</span><Price v={tick?.mid ?? analysis.price} /></li>
              {analysis.levels.filter(l => l.kind === 'support').map(l => (
                <li key={'s' + l.price} className="flex justify-between"><span className="text-bull">{t('lvl.support')} <span className="text-[11px] text-ink-400">{t('lvl.touches', { n: l.touches })}</span></span><Price v={l.price} /></li>
              ))}
            </ul>
          ) : <Empty>{t('common.loading')}</Empty>}
        </Card>
      </div>
    </div>
  );
}
