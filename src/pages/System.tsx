import { useState } from 'react';
import { ApiError, api, fmtTime, useStatus, type TelegramStatus } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, btnCls, cx } from '../components/ui';

function TelegramCard({ tg, onSent }: { tg: TelegramStatus; onSent: () => void }) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const test = async () => {
    setBusy(true); setMsg(null);
    try { await api('/api/telegram/test', { method: 'POST' }); setMsg({ ok: true, text: t('tg.sent') }); onSent(); }
    catch (e) { setMsg({ ok: false, text: t(e instanceof ApiError ? e.code : 'e.network') }); }
    finally { setBusy(false); }
  };
  const ready = tg.configured && tg.chats > 0;
  const row = (k: string, v: React.ReactNode, tone?: 'ok' | 'bad') => (
    <div className="flex justify-between gap-3 border-b border-ink-800 py-2 text-sm"><span className="shrink-0 text-ink-400">{t(k)}</span><span className={cx('text-end', tone === 'ok' && 'text-bull', tone === 'bad' && 'text-bear')}>{v}</span></div>
  );
  return (
    <Card title={t('tg.title')} right={<span className={cx('rounded px-2 py-0.5 text-[11px]', ready ? (tg.lastError ? 'bg-gold-500/15 text-gold-300' : 'bg-bull/15 text-bull') : 'bg-ink-700 text-ink-300')}>{ready ? (tg.lastError ? t('tg.activeWarn') : t('tg.active')) : tg.configured ? t('tg.partial') : t('sys.notConfigured')}</span>}>
      <p className="mb-2 text-xs text-ink-400">{t('tg.what')}</p>
      {tg.configured && <>
        {row('tg.bot', tg.username ? <a className="text-gold-300 underline" href={`https://t.me/${tg.username}`} target="_blank" rel="noreferrer">@{tg.username}</a> : '—')}
        {row('tg.chats', tg.chats || t('sys.no'), tg.chats ? 'ok' : 'bad')}
        {row('tg.horizons', tg.horizons.map(h => t('h.' + h)).join(', '))}
        {row('tg.lastSent', <span className="num">{fmtTime(tg.lastSent, lang, true)}</span>)}
        {(tg.others ?? 0) > 0 && row('tg.dupTitle', <><div>{t('tg.dup', { n: (tg.others ?? 0) + 1 })}</div>{tg.passive && <div className="text-[11px] text-ink-400">{t('tg.passive')}</div>}</>, 'bad')}
        {tg.lastError && row('sys.error', <>{tg.lastError}{tg.lastErrorAt ? <span className="num ms-1 text-ink-500">({fmtTime(tg.lastErrorAt, lang, true)})</span> : null}{ready && <div className="text-[11px] text-ink-400">{t('tg.transient')}</div>}</>, 'bad')}
      </>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className={btnCls.ghost} disabled={busy || !tg.configured || !tg.chats} onClick={test}>{busy ? t('common.loading') : t('tg.test')}</button>
        {msg ? <span className={cx('text-xs', msg.ok ? 'text-bull' : 'text-bear')}>{msg.text}</span>
          : !tg.configured ? <span className="text-xs text-ink-400">{t('tg.needToken')}</span>
          : !tg.chats ? <span className="text-xs text-ink-400">{t('tg.needChat')}</span> : null}
      </div>
      {!ready && (
        <ol className="mt-3 list-decimal space-y-1 ps-5 text-xs text-ink-300">
          <li>{t('tg.s1')}</li><li>{t('tg.s2')}</li><li>{t('tg.s3')}</li><li>{t('tg.s4')}</li><li>{t('tg.s5')}</li>
        </ol>
      )}
    </Card>
  );
}

export function SystemPage() {
  const { t, lang } = useI18n();
  const { status, market, reload } = useStatus();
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
      {status.telegram && <TelegramCard tg={status.telegram} onSent={reload} />}
    </div>
  );
}
