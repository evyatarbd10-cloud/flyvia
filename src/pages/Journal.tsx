import { useState } from 'react';
import { fmt, fmtTime, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, cx } from '../components/ui';

interface Trade { id: string; side: 'buy' | 'sell'; lots: number; entry: number; exit: number; sl: number; tp: number | null; openedAt: number; closedAt: number; closeReason: 'sl' | 'tp' | 'manual'; pnl: number; reason: string; supporting: string[]; horizon: string | null; forecastDirection: string | null }
interface Group { key: string; trades: number; wins: number; pnl: number }
interface Journal { trades: Trade[]; daily: Group[]; weekly: Group[]; monthly: Group[] }

export function JournalPage() {
  const { t, lang } = useI18n();
  const { data } = useResource<Journal>('/api/demo/journal', ['demo']);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  if (!data) return <Empty>{t('common.loading')}</Empty>;
  const factorLabel = (k: string) => t(k + '.+') !== k + '.+' ? t(k + '.+').split(' — ')[0].replace(/\{.*?\}/g, '').trim() : k.replace('f.', '');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t('j.title')}</h1>
        <span className="text-xs text-ink-400">🔒 {t('j.immutable')}</span>
      </div>
      <Card title={t('j.period')} right={
        <div className="flex gap-1 rounded-lg bg-ink-800 p-1">{(['daily', 'weekly', 'monthly'] as const).map(p => (
          <button key={p} type="button" onClick={() => setPeriod(p)} className={cx('rounded-md px-3 py-1 text-xs font-semibold', period === p ? 'bg-gold-500 text-ink-950' : 'text-ink-300')}>{t('j.' + p)}</button>
        ))}</div>}>
        {data[period].length ? (
          <table className="w-full text-sm">
            <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700"><th className="py-2 text-start">{t('j.period')}</th><th className="text-end">{t('j.trades')}</th><th className="text-end">{t('j.winRate')}</th><th className="text-end">{t('demo.pnl')}</th></tr></thead>
            <tbody className="num">{data[period].map(g => (
              <tr key={g.key} className="border-b border-ink-800"><td className="py-2">{g.key}</td><td className="text-end">{g.trades}</td><td className="text-end">{Math.round(g.wins / g.trades * 100)}%</td>
                <td className={cx('text-end font-bold', g.pnl >= 0 ? 'text-bull' : 'text-bear')}>{g.pnl >= 0 ? '+' : ''}{fmt(g.pnl)}</td></tr>
            ))}</tbody>
          </table>
        ) : <Empty>{t('j.noTrades')}</Empty>}
      </Card>
      <Card title={t('j.trades')}>
        {data.trades.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
                <th className="py-2 text-start">{t('demo.time')}</th><th className="text-start">{t('demo.side')}</th><th className="text-end">{t('demo.lots')}</th><th className="text-end">{t('demo.entry')}</th><th className="text-end">{t('demo.exit')}</th>
                <th className="text-start ps-4">{t('demo.reason')}</th><th className="text-start">{t('j.supporting')}</th><th className="text-end">{t('j.result')}</th><th className="text-end">{t('demo.pnl')}</th>
              </tr></thead>
              <tbody>{data.trades.map(x => (
                <tr key={x.id} className="border-b border-ink-800 align-top">
                  <td className="num py-2">{fmtTime(x.openedAt, lang, true)}<div className="text-[11px] text-ink-400">→ {fmtTime(x.closedAt, lang, true)}</div></td>
                  <td className={cx('font-bold', x.side === 'buy' ? 'text-bull' : 'text-bear')}>{x.side === 'buy' ? t('demo.buy') : t('demo.sell')}</td>
                  <td className="num text-end">{x.lots.toFixed(2)}</td><td className="num text-end">{fmt(x.entry)}</td><td className="num text-end">{fmt(x.exit)}</td>
                  <td className="max-w-[220px] ps-4 text-xs text-ink-300">{x.reason || '—'}</td>
                  <td className="text-xs text-ink-400">{x.supporting.length ? x.supporting.map(factorLabel).join(', ') : '—'}</td>
                  <td className="text-end text-xs">{t('cr.' + x.closeReason)}</td>
                  <td className={cx('num text-end font-bold', x.pnl >= 0 ? 'text-bull' : 'text-bear')}>{x.pnl >= 0 ? '+' : ''}{fmt(x.pnl)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <Empty>{t('j.noTrades')}</Empty>}
      </Card>
    </div>
  );
}
