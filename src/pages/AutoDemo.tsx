/* חשבון דמו אוטומטי — כל עסקה שהמערכת שולחת נפתחת כאן בזמן אמת, במחיר החי, עם מרווח, החלקה ועמלה.
   זה המבחן הפשוט ביותר: האם המערכת מרוויחה או מפסידה. כסף וירטואלי בלבד. */
import { useEffect } from 'react';
import { fmt, fmtTime, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, cx } from '../components/ui';
import { Kpi, pct, tone } from './research/common';

const money = (v: number | null | undefined) => v == null ? '—' : '⁦' + (v > 0 ? '+' : '') + fmt(v) + '$⁩';

export function AutoDemoPage() {
  const { t, lang } = useI18n();
  const { data: s, reload } = useResource<any>('/api/demo/auto', ['demo-auto', 'outcome']);
  useEffect(() => { const i = setInterval(reload, 5000); return () => clearInterval(i); }, [reload]); // רווח צף
  if (!s) return <Empty>{t('common.loading')}</Empty>;
  if (!s.enabled) return <Empty>{t('ad.off')}</Empty>;
  const a = s.account, st = s.stats;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gold-500/30 bg-gold-500/5 p-3 text-sm text-ink-200">
        <p>{t('ad.intro', { r: s.riskPct, c: fmt(s.costPerTrade) })}</p>
        <p className="mt-1 text-xs text-gold-300">{t(s.stfMode === 'monitor' ? 'ad.monitor' : 'ad.enforce')}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Kpi label={t('ad.balance')} value={fmt(a.balance)} sub={t('ad.initial', { v: fmt(a.initial, 0) })} />
        <Kpi label={t('ad.equity')} value={fmt(a.equity)} sub={a.positions.length ? t('ad.floating', { v: money(a.floating) }) : undefined} cls={tone(a.floating)} />
        <Kpi label={t('ad.pnl')} value={money(st.pnl)} sub={pct(st.ret, 2)} cls={tone(st.pnl)} />
        <Kpi label={t('ad.trades')} value={st.n} sub={st.open ? t('ad.open', { n: st.open }) : undefined} />
        <Kpi label={t('ad.win')} value={pct(st.winRate)} sub={st.n ? `${st.wins}/${st.n}` : undefined} />
        <Kpi label="Profit Factor" value={st.pf == null ? '—' : fmt(st.pf)} cls={tone((st.pf ?? 1) - 1)} />
        <Kpi label={t('ad.avg')} value={st.avgWin == null ? '—' : '+' + fmt(st.avgWin)} sub={st.avgLoss == null ? undefined : t('ad.avgLoss', { v: fmt(st.avgLoss) })} />
        <Kpi label={t('ad.dd')} value={pct(st.maxDD, 1)} cls="text-bear" />
      </div>
      {st.n < 30 && <p className="-mt-2 text-[11px] text-gold-300">{t('ad.few', { n: st.n })}</p>}

      <Card title={t('ad.curve')}>
        {s.curve.length >= 2 ? <Curve pts={s.curve} base={a.initial} /> : <Empty>{t('ad.noClosed')}</Empty>}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('ad.byH')}>
          <Groups rows={s.byHorizon} label={k => k.startsWith('pick:') ? '⭐ ' + t('h.' + k.slice(5)) : t('h.' + k)} />
        </Card>
        <Card title={t('ad.byStf')}>
          <Groups rows={s.byStf} label={k => k === 'none' ? t('ad.stfNone') : t('dc.' + k)} />
          <p className="mt-2 text-[11px] text-ink-400">{t('ad.byStfNote')}</p>
        </Card>
      </div>

      <Card title={t('ad.positions')}>
        {a.positions.length ? (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="text-[11px] text-ink-400"><tr>{['demo.time', 'demo.side', 'demo.lots', 'demo.entry', 'ad.sl', 'ad.tp', 'demo.pnl'].map(k => <th key={k} className="px-1.5 py-1 text-start font-normal">{t(k)}</th>)}</tr></thead>
            <tbody className="num">{a.positions.map((p: any) => (
              <tr key={p.id} className="border-t border-ink-800"><td className="px-1.5 py-1 text-[11px]">{fmtTime(p.openedAt, lang, true)} · {p.horizon ? t('h.' + p.horizon) : ''} · TP{p.reason.split(':')[2]}</td>
                <td className={cx('px-1.5 font-bold', p.side === 'buy' ? 'text-bull' : 'text-bear')}>{p.side === 'buy' ? 'BUY' : 'SELL'}</td><td className="px-1.5">{p.lots.toFixed(2)}</td>
                <td className="px-1.5">{fmt(p.entry)}</td><td className="px-1.5">{fmt(p.sl)}</td><td className="px-1.5">{fmt(p.tp)}</td><td className={cx('px-1.5 font-bold', tone(p.pnl))}>{money(p.pnl)}</td></tr>))}</tbody>
          </table></div>
        ) : <Empty>{t('ad.noOpen')}</Empty>}
      </Card>

      <Card title={t('ad.list')}>
        {s.trades.length ? (
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
            <thead className="text-[11px] text-ink-400"><tr>{['demo.time', 'sf.col.h', 'demo.side', 'demo.lots', 'demo.entry', 'ad.sl', 'ad.exitBy', 'ad.stf', 'demo.pnl'].map(k => <th key={k} className="px-1.5 py-1 text-start font-normal">{t(k)}</th>)}</tr></thead>
            <tbody className="num">{s.trades.map((x: any) => (
              <tr key={x.id} className="border-t border-ink-800">
                <td className="px-1.5 py-1 text-[11px]">{fmtTime(x.openedAt, lang, true)}{x.closedAt ? <div className="text-ink-500">→ {fmtTime(x.closedAt, lang, true)}</div> : null}</td>
                <td className="px-1.5">{x.pick ? '⭐ ' : ''}{t('h.' + x.horizon)}</td>
                <td className={cx('px-1.5 font-bold', x.side === 'buy' ? 'text-bull' : 'text-bear')}>{x.side === 'buy' ? 'BUY' : 'SELL'}</td>
                <td className="px-1.5">{x.lots.toFixed(2)} <span className="text-[10px] text-ink-500">({x.parts})</span></td>
                <td className="px-1.5">{fmt(x.entry)}</td><td className="px-1.5">{fmt(x.sl)}</td>
                <td className="px-1.5 text-[11px]">{x.open ? <span className="text-gold-300">{t('ad.isOpen', { n: x.open })}</span> : x.reasons.map((r: string) => t('cr.' + r)).join(' · ')}</td>
                <td className="px-1.5 text-[11px]">{x.stf ? `${t('dc.' + x.stf.decision)} · ${x.stf.score}` : '—'}</td>
                <td className={cx('px-1.5 font-bold', tone(x.pnl))}>{x.open && !x.reasons.length ? '—' : money(x.pnl)}</td>
              </tr>))}</tbody>
          </table></div>
        ) : <Empty>{t('ad.none')}</Empty>}
      </Card>

      {s.rejected.length > 0 && <Card title={t('ad.rejected')}>
        <ul className="space-y-1 text-xs text-ink-300">{s.rejected.map((r: any, i: number) => <li key={i}><span className="num text-ink-500">{fmtTime(r.time, lang, true)}</span> · {r.p?.h ? t('h.' + r.p.h) + ' · ' : ''}{t(r.reason, r.p)}</li>)}</ul>
        <p className="mt-2 text-[11px] text-ink-500">{t('ad.rejectedNote')}</p>
      </Card>}
    </div>
  );
}

function Groups({ rows, label }: { rows: any[]; label: (k: string) => string }) {
  const { t } = useI18n();
  if (!rows.length) return <Empty>{t('ad.noClosed')}</Empty>;
  return (
    <table className="w-full text-sm"><thead className="text-[11px] text-ink-400"><tr><th className="py-1 text-start font-normal" /><th className="text-start font-normal">{t('ad.trades')}</th><th className="text-start font-normal">{t('ad.win')}</th><th className="text-start font-normal">{t('ad.pnl')}</th></tr></thead>
      <tbody className="num">{rows.map(r => <tr key={r.key} className="border-t border-ink-800"><td className="py-1">{label(r.key)}</td><td>{r.n}</td><td>{pct(r.wins / r.n, 0)}</td><td className={cx('font-bold', tone(r.pnl))}>{money(r.pnl)}</td></tr>)}</tbody>
    </table>
  );
}

function Curve({ pts, base }: { pts: { t: number; eq: number }[]; base: number }) {
  const W = 700, H = 170, pad = 6;
  const all = [base, ...pts.map(p => p.eq)], lo = Math.min(...all), hi = Math.max(...all);
  const x = (i: number) => pad + i / pts.length * (W - 2 * pad), y = (v: number) => pad + (hi - v) / (hi - lo || 1) * (H - 2 * pad);
  const d = [`M${x(0)},${y(base)}`, ...pts.map((p, i) => `L${x(i + 1)},${y(p.eq)}`)].join(' ');
  const up = pts[pts.length - 1].eq >= base;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: H, direction: 'ltr' }}>
      <line x1={0} x2={W} y1={y(base)} y2={y(base)} stroke="#334155" strokeDasharray="3 3" />
      <path d={d} fill="none" stroke={up ? '#22c55e' : '#ef4444'} strokeWidth={2} />
    </svg>
  );
}
