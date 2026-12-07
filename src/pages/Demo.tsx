import { useEffect, useMemo, useState } from 'react';
import type { Forecast, Horizon } from '../../shared/types';
import { HORIZONS } from '../../shared/types';
import { positionSize } from '../../shared/risk';
import { api, ApiError, fmt, fmtTime, useForecasts, useResource, useTick } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, Field, Stat, btnCls, cx, inputCls } from '../components/ui';

interface Settings { maxRiskPct: number; dailyLossPct: number; maxTradesPerDay: number; commissionPerLot: number; slippage: number; contractSize: number }
export interface DemoSummary {
  accountId: string; initial: number; settings: Settings; balance: number; equity: number; floating: number;
  positions: { id: string; side: 'buy' | 'sell'; lots: number; entry: number; sl: number; tp: number | null; openedAt: number; reason: string; horizon: Horizon | null; pnl: number | null }[];
  today: { opened: number; realized: number; startBalance: number; lossLimitHit: boolean; tradesLimitHit: boolean };
  rejected: { time: number; reason: string; p?: Record<string, number | string> }[];
}

export function DemoPage({ preset, clearPreset }: { preset: Forecast | null; clearPreset: () => void }) {
  const { t, lang } = useI18n();
  const { data: acc, reload } = useResource<DemoSummary>('/api/demo', ['demo', 'demo-tick']);
  const tick = useTick();
  const forecasts = useForecasts();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [lots, setLots] = useState('0.10');
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [reason, setReason] = useState('');
  const [horizon, setHorizon] = useState<Horizon | ''>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const fill = (f: Forecast) => {
    if (f.direction === 'WAIT') return;
    setSide(f.direction === 'LONG' ? 'buy' : 'sell');
    setSl(String(f.sl)); setTp(String(f.tp)); setHorizon(f.horizon);
    setReason(`${t('nav.forecasts')} ${t('h.' + f.horizon)}: ${f.direction} · ${t('fc.quality')} ${f.quality}`);
  };
  useEffect(() => { if (preset) { fill(preset); clearPreset(); } }, [preset]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = tick ? (side === 'buy' ? tick.ask : tick.bid) : null;
  const preview = useMemo(() => {
    if (!acc || entry == null || !sl) return null;
    const dist = Math.abs(entry - Number(sl));
    const risk = dist * Number(lots) * acc.settings.contractSize + acc.settings.commissionPerLot * Number(lots);
    return { risk, pct: (risk / acc.equity) * 100 };
  }, [acc, entry, sl, lots]);

  const sizeByRisk = () => {
    if (!acc || entry == null || !sl) return;
    const r = positionSize({ balance: acc.equity, riskPct: acc.settings.maxRiskPct, slDistance: Math.abs(entry - Number(sl)), commissionPerLot: acc.settings.commissionPerLot, spec: { contractSize: acc.settings.contractSize, lotStep: 0.01, minLot: 0.01, maxLot: 50 } });
    setLots(r.lots.toFixed(2));
  };

  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      await api('/api/demo/orders', { method: 'POST', body: JSON.stringify({ side, lots: Number(lots), sl: Number(sl), tp: tp === '' ? null : Number(tp), reason, horizon: horizon || null }) });
      setMsg({ ok: true, text: t('demo.opened') }); setReason(''); reload();
    } catch (e) {
      const err = e as ApiError;
      setMsg({ ok: false, text: t(err.code, err.p) }); reload();
    } finally { setBusy(false); }
  };

  const closePos = async (id: string) => {
    try { await api(`/api/demo/positions/${id}/close`, { method: 'POST' }); setMsg({ ok: true, text: t('demo.closed') }); }
    catch (e) { setMsg({ ok: false, text: t((e as ApiError).code) }); }
    reload();
  };

  if (!acc) return <Empty>{t('common.loading')}</Empty>;
  const blocked = acc.today.lossLimitHit || acc.today.tradesLimitHit;
  const fc = horizon ? forecasts[horizon] : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t('demo.title')}</h1>
        <span className="rounded-lg bg-gold-500/10 px-3 py-1 text-xs text-gold-300">🛡 {t('demo.virtual')}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat label={t('demo.balance')} value={`$${fmt(acc.balance)}`} />
        <Stat label={t('demo.equity')} value={`$${fmt(acc.equity)}`} tone="gold" />
        <Stat label={t('demo.floating')} value={`${acc.floating >= 0 ? '+' : ''}${fmt(acc.floating)}`} tone={acc.floating > 0 ? 'up' : acc.floating < 0 ? 'down' : undefined} />
        <Stat label={t('demo.todayPnl')} value={`${acc.today.realized >= 0 ? '+' : ''}${fmt(acc.today.realized)}`} tone={acc.today.realized > 0 ? 'up' : acc.today.realized < 0 ? 'down' : undefined} sub={`${t('set.dailyLossPct')}: ${acc.settings.dailyLossPct}%`} />
        <Stat label={t('demo.tradesToday')} value={`${acc.today.opened} / ${acc.settings.maxTradesPerDay}`} tone={acc.today.tradesLimitHit ? 'down' : undefined} />
      </div>
      {blocked && <div className="rounded-xl border border-bear/40 bg-bear/10 px-4 py-2.5 text-sm text-red-200">⛔ {t('demo.limitsHit')}</div>}

      <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
        <Card title={t('demo.ticket')}>
          <div className="mb-3 flex gap-2">
            <button type="button" onClick={() => setSide('buy')} className={cx(btnCls.buy, side === 'buy' ? 'bg-bull text-ink-950' : 'bg-ink-800 text-ink-300')}>▲ {t('demo.buy')} <span className="num block text-xs font-normal">{fmt(tick?.ask)}</span></button>
            <button type="button" onClick={() => setSide('sell')} className={cx(btnCls.buy, side === 'sell' ? 'bg-bear text-white' : 'bg-ink-800 text-ink-300')}>▼ {t('demo.sell')} <span className="num block text-xs font-normal">{fmt(tick?.bid)}</span></button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('demo.lots')}><input className={inputCls} type="number" step="0.01" min="0.01" value={lots} onChange={e => setLots(e.target.value)} /></Field>
            <Field label={t('demo.horizon')}>
              <select className={inputCls} value={horizon} onChange={e => setHorizon(e.target.value as Horizon | '')}>
                <option value="">{t('demo.none')}</option>
                {HORIZONS.map(h => <option key={h} value={h}>{t('h.' + h)} · {forecasts[h]?.direction ?? '—'}</option>)}
              </select>
            </Field>
            <Field label={t('demo.sl')}><input className={inputCls} type="number" step="0.01" value={sl} onChange={e => setSl(e.target.value)} /></Field>
            <Field label={t('demo.tp')}><input className={inputCls} type="number" step="0.01" value={tp} onChange={e => setTp(e.target.value)} /></Field>
          </div>
          <div className="mt-3"><Field label={t('demo.reason')}><textarea className={cx(inputCls, 'min-h-[60px] py-2 font-sans')} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnCls.ghost} disabled={!fc || fc.direction === 'WAIT'} onClick={() => fc && fill(fc)}>{t('demo.fromForecast')}</button>
            <button type="button" className={btnCls.ghost} disabled={!sl || entry == null} onClick={sizeByRisk}>{t('demo.sizeByRisk')}</button>
          </div>
          {preview && (
            <p className={cx('mt-3 rounded-lg px-3 py-2 text-xs', preview.pct > acc.settings.maxRiskPct ? 'bg-bear/10 text-red-200' : 'bg-ink-800 text-ink-300')}>
              {t('demo.riskPreview', { usd: `$${fmt(preview.risk)}`, pct: fmt(preview.pct), max: acc.settings.maxRiskPct })}
            </p>
          )}
          <button type="button" className={cx(btnCls.gold, 'mt-3 w-full')} disabled={busy || !sl || !lots} onClick={submit}>{t('demo.submit')}</button>
          {msg && <p role="status" className={cx('mt-2 text-sm', msg.ok ? 'text-bull' : 'text-red-300')}>{msg.text}</p>}
        </Card>

        <div className="min-w-0 space-y-4">
          <Card title={t('demo.positions')}>
            {acc.positions.length ? (<>
              {/* מובייל: כרטיסים */}
              <ul className="space-y-2 md:hidden">
                {acc.positions.map(p => (
                  <li key={p.id} className="rounded-xl border border-ink-700 bg-ink-800/50 p-3">
                    <div className="flex items-center justify-between">
                      <span className={cx('font-bold', p.side === 'buy' ? 'text-bull' : 'text-bear')}>{p.side === 'buy' ? t('demo.buy') : t('demo.sell')} <span className="num">{p.lots.toFixed(2)}</span></span>
                      <span className={cx('num font-bold', (p.pnl ?? 0) >= 0 ? 'text-bull' : 'text-bear')}>{p.pnl == null ? '—' : `${p.pnl >= 0 ? '+' : ''}${fmt(p.pnl)}`}</span>
                    </div>
                    <div className="mt-1 grid grid-cols-3 gap-2 text-xs text-ink-400">
                      <span>{t('demo.entry')}<br /><span className="num text-ink-200">{fmt(p.entry)}</span></span>
                      <span>SL<br /><span className="num text-bear">{fmt(p.sl)}</span></span>
                      <span>TP<br /><span className="num text-bull">{fmt(p.tp)}</span></span>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="num text-xs text-ink-400">{fmtTime(p.openedAt, lang, true)}</span>
                      <button type="button" className={btnCls.ghost} onClick={() => closePos(p.id)}>{t('demo.close')}</button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[600px] text-sm">
                  <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
                    <th className="py-2 text-start">{t('demo.time')}</th><th className="text-start">{t('demo.side')}</th><th className="text-end">{t('demo.lots')}</th><th className="text-end">{t('demo.entry')}</th><th className="text-end">SL</th><th className="text-end">TP</th><th className="text-end">{t('demo.pnl')}</th><th />
                  </tr></thead>
                  <tbody className="num">
                    {acc.positions.map(p => (
                      <tr key={p.id} className="border-b border-ink-800">
                        <td className="py-2">{fmtTime(p.openedAt, lang, true)}</td>
                        <td className={cx('font-sans font-bold', p.side === 'buy' ? 'text-bull' : 'text-bear')}>{p.side === 'buy' ? t('demo.buy') : t('demo.sell')}</td>
                        <td className="text-end">{p.lots.toFixed(2)}</td><td className="text-end">{fmt(p.entry)}</td><td className="text-end text-bear">{fmt(p.sl)}</td><td className="text-end text-bull">{fmt(p.tp)}</td>
                        <td className={cx('text-end font-bold', (p.pnl ?? 0) >= 0 ? 'text-bull' : 'text-bear')}>{p.pnl == null ? '—' : `${p.pnl >= 0 ? '+' : ''}${fmt(p.pnl)}`}</td>
                        <td className="text-end"><button type="button" className={btnCls.ghost} onClick={() => closePos(p.id)}>{t('demo.close')}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>) : <Empty>{t('demo.noPositions')}</Empty>}
          </Card>

          <SettingsCard settings={acc.settings} onSaved={reload} />

          {acc.rejected.length > 0 && (
            <Card title={t('demo.rejected')}>
              <ul className="space-y-1 text-xs">{acc.rejected.map((r, i) => <li key={i} className="flex justify-between gap-3"><span className="text-red-300">{t(r.reason, r.p)}</span><span className="num shrink-0 text-ink-400">{fmtTime(r.time, lang, true)}</span></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function SettingsCard({ settings, onSaved }: { settings: Settings; onSaved: () => void }) {
  const { t } = useI18n();
  const [s, setS] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => setS(Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)]))), [settings]);
  const keys = Object.keys(settings) as (keyof Settings)[];
  const save = async () => {
    await api('/api/demo/settings', { method: 'PUT', body: JSON.stringify(Object.fromEntries(keys.map(k => [k, Number(s[k])]))) });
    setSaved(true); setTimeout(() => setSaved(false), 2000); onSaved();
  };
  const reset = async () => { if (window.confirm(t('demo.resetConfirm'))) { await api('/api/demo/reset', { method: 'POST' }); onSaved(); } };
  return (
    <Card title={t('demo.settings')} right={<button type="button" className="text-xs text-ink-400 hover:text-red-300" onClick={reset}>{t('demo.reset')}</button>}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {keys.map(k => <Field key={k} label={t('set.' + k)}><input className={inputCls} type="number" step="any" value={s[k] ?? ''} onChange={e => setS({ ...s, [k]: e.target.value })} /></Field>)}
      </div>
      <div className="mt-3 flex items-center gap-3"><button type="button" className={btnCls.gold} onClick={save}>{t('demo.save')}</button>{saved && <span className="text-sm text-bull">✓ {t('demo.saved')}</span>}</div>
    </Card>
  );
}
