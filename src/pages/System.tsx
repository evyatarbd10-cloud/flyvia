import { fmtTime, useStatus } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, cx } from '../components/ui';

export function SystemPage() {
  const { t, lang } = useI18n();
  const { status, market } = useStatus();
  if (!status || !market) return <Empty>{t('common.loading')}</Empty>;
  const row = (k: string, v: React.ReactNode, tone?: 'ok' | 'bad') => (
    <div className="flex justify-between border-b border-ink-800 py-2 text-sm"><span className="text-ink-400">{t(k)}</span><span className={cx(tone === 'ok' && 'text-bull', tone === 'bad' && 'text-bear')}>{v}</span></div>
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('sys.market')}>
        {row('sys.provider', market.provider + (market.simulated ? ' ⚠' : ''), market.simulated ? 'bad' : undefined)}
        {row('sys.instrument', market.instrument)}
        {row('sys.connected', market.connected ? t('sys.yes') : t('sys.no'), market.connected ? 'ok' : 'bad')}
        {row('sys.updates', market.pollSec ? t('sys.everyN', { n: market.pollSec }) : t('sys.stream'))}
        {market.basis != null && row('sys.basis', <span className="num">{(market.basis >= 0 ? '+' : '') + market.basis.toFixed(2)}$</span>)}
        {market.note && row('sys.note', market.note, 'bad')}
        {row('sys.marketOpen', market.marketOpen ? t('sys.open') : t('sys.closed'))}
        {row('sys.lastTick', <span className="num">{fmtTime(market.lastTick, lang, true)}</span>)}
        {row('sys.lastCandle', <span className="num">{fmtTime(market.lastCandleUpdate, lang, true)}</span>)}
        {market.error && row('sys.error', market.error, 'bad')}
        {row('sys.storage', status.storage.persistent ? t('sys.persistent') : t('sys.ephemeral'), status.storage.persistent && !status.storage.error ? 'ok' : 'bad')}
        {status.storage.error && row('sys.storageError', status.storage.error, 'bad')}
      </Card>
      <Card title={t('sys.services')}>
        <ul className="space-y-2">
          {status.services.map(s => (
            <li key={s.id} className="rounded-xl border border-ink-700 bg-ink-800/50 p-3">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold">{t('svc.' + s.id)}</span>
                <span className={cx('shrink-0 rounded px-2 py-0.5 text-[11px]', s.configured ? 'bg-bull/15 text-bull' : 'bg-ink-700 text-ink-300')}>{s.configured ? t('sys.configured') : t('sys.notConfigured')}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-400">
                {s.required && <span>{t('sys.requires')}: <code className="text-gold-300">{s.required}</code></span>}
                <span>{s.paid ? '💳 ' + t('sys.paid') : t('sys.free')}</span>
                <span>{t('sys.phase')} {s.phase}</span>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-400"><b className="text-ink-300">{t('sys.howto')}: </b>{t('sys.howtoText')}</p>
      </Card>
    </div>
  );
}
