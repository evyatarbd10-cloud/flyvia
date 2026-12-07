import { useEffect, useState } from 'react';
import { positionSize } from '../../shared/risk';
import { fmt, useAnalysis, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Field, Stat, btnCls, inputCls } from '../components/ui';
import type { DemoSummary } from './Demo';

export function RiskPage() {
  const { t } = useI18n();
  const { data: acc } = useResource<DemoSummary>('/api/demo', ['demo']);
  const a = useAnalysis('15m');
  const [v, setV] = useState({ account: '10000', pct: '1', sl: '5', rr: '2', contract: '100', step: '0.01', commission: '7' });
  useEffect(() => { if (acc) setV(x => ({ ...x, account: String(Math.round(acc.equity)), pct: String(acc.settings.maxRiskPct), contract: String(acc.settings.contractSize), commission: String(acc.settings.commissionPerLot) })); }, [acc?.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const step = Number(v.step) || 0.01;
  const r = positionSize({ balance: Number(v.account), riskPct: Number(v.pct), slDistance: Number(v.sl), commissionPerLot: Number(v.commission), spec: { contractSize: Number(v.contract) || 100, lotStep: step, minLot: step, maxLot: 100 } });
  const profit = r.lots * Number(v.sl) * Number(v.rr) * (Number(v.contract) || 100) - r.lots * Number(v.commission);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card title={t('risk.title')}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Field label={t('risk.account')} hint={acc && <button type="button" className="text-gold-400 hover:underline" onClick={() => setV({ ...v, account: String(Math.round(acc.equity)) })}>{t('risk.useDemo')}: ${fmt(acc.equity, 0)}</button>}><input className={inputCls} type="number" value={v.account} onChange={set('account')} /></Field>
          <Field label={t('risk.pct')}><input className={inputCls} type="number" step="0.1" value={v.pct} onChange={set('pct')} /></Field>
          <Field label={t('risk.slDist')} hint={a && <span>{t('risk.atrHint', { tf: '15m', v: fmt(a.atr) })} · <button type="button" className="text-gold-400 hover:underline" onClick={() => setV({ ...v, sl: (a.atr * 1.5).toFixed(2) })}>{t('risk.useAtr')}</button></span>}><input className={inputCls} type="number" step="0.01" value={v.sl} onChange={set('sl')} /></Field>
          <Field label={t('risk.rr')}><input className={inputCls} type="number" step="0.1" value={v.rr} onChange={set('rr')} /></Field>
          <Field label={t('risk.contract')}><input className={inputCls} type="number" value={v.contract} onChange={set('contract')} /></Field>
          <Field label={t('risk.commission')}><input className={inputCls} type="number" step="0.5" value={v.commission} onChange={set('commission')} /></Field>
          <Field label={t('risk.step')}><input className={inputCls} type="number" step="0.01" value={v.step} onChange={set('step')} /></Field>
        </div>
        <p className="mt-4 rounded-lg bg-ink-800/70 px-3 py-2 text-xs text-ink-400">{t('risk.note')}</p>
      </Card>
      <div className="space-y-4">
        <Card title={t('risk.lots')}>
          <div className="num text-5xl font-extrabold text-gold-400">{r.lots.toFixed(2)}</div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Stat label={t('risk.loss')} value={`-$${fmt(r.lossAtSl)}`} tone="down" />
            <Stat label={t('risk.profit')} value={`+$${fmt(Math.max(0, profit))}`} tone="up" />
          </div>
          {r.tooSmall && <p className="mt-3 rounded-lg bg-bear/10 px-3 py-2 text-xs text-red-200">{t('risk.tooSmall')}</p>}
        </Card>
        {acc && (
          <Card title={t('risk.limits')}>
            <div className="grid grid-cols-2 gap-2">
              <Stat label={t('set.dailyLossPct')} value={`${acc.settings.dailyLossPct}% · $${fmt(acc.today.startBalance * acc.settings.dailyLossPct / 100, 0)}`} />
              <Stat label={t('set.maxTradesPerDay')} value={`${acc.today.opened} / ${acc.settings.maxTradesPerDay}`} />
            </div>
            <p className="mt-2 text-xs text-ink-400">{t('demo.settings')} → {t('nav.demo')}</p>
          </Card>
        )}
        <button type="button" className={btnCls.ghost + ' w-full'} onClick={() => setV({ account: '10000', pct: '1', sl: '5', rr: '2', contract: '100', step: '0.01', commission: '7' })}>↺ {t('common.resetForm')}</button>
      </div>
    </div>
  );
}
