/* סיכום שבועי: כל עסקה פוטנציאלית שהמערכת זיהתה, איך הסתיימה, ואילו שיטות עבדו */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { report, pnlPoints, methodOf, type Signal } from '../../shared/report';
import { api, fmt, fmtTime } from '../api';
import { useI18n } from '../i18n';
import { Card, DirBadge, Empty, Stat, btnCls, cx } from '../components/ui';

/** תחילת השבוע (ראשון 00:00 שעון מקומי) */
export function weekStart(t: number) {
  const d = new Date(t * 1000);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d.getTime() / 1000;
}
const addWeeks = (t: number, n: number) => { const d = new Date(t * 1000); d.setDate(d.getDate() + 7 * n); return d.getTime() / 1000; };
const sign = (v: number) => (v > 0 ? '+' : '') + fmt(v);
const tone = (v: number | null) => v == null || v === 0 ? '' : v > 0 ? 'text-bull' : 'text-bear';

export function useWeekSignals(from: number, to: number) {
  const [data, setData] = useState<{ signals: Signal[]; first: number | null } | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    setData(null); setError(false);
    const load = () => api<{ signals: Signal[]; first: number | null }>(`/api/signals?from=${from}&to=${to}`).then(d => alive && setData(d)).catch(() => alive && setError(true));
    load();
    const iv = setInterval(load, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [from, to]);
  return { data, error };
}

function Curve({ points }: { points: { t: number; r: number }[] }) {
  if (points.length < 2) return null;
  const W = 600, H = 140, P = 8;
  const rs = [0, ...points.map(p => p.r)], min = Math.min(...rs), max = Math.max(...rs), span = max - min || 1;
  const x = (i: number) => P + (i / points.length) * (W - 2 * P);
  const y = (r: number) => H - P - ((r - min) / span) * (H - 2 * P);
  const d = [`M${x(0)},${y(0)}`, ...points.map((p, i) => `L${x(i + 1)},${y(p.r)}`)].join(' ');
  const last = points[points.length - 1].r;
  return (
    <div dir="ltr"><svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label="R">
      <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="#262c35" strokeDasharray="4 4" />
      <path d={d} fill="none" stroke={last >= 0 ? '#22c55e' : '#ef4444'} strokeWidth="2" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={i} cx={x(i + 1)} cy={y(p.r)} r="2.5" fill={last >= 0 ? '#22c55e' : '#ef4444'} />)}
    </svg></div>
  );
}

export function WeeklyPage() {
  const { t, tm, lang } = useI18n();
  const [from, setFrom] = useState(() => weekStart(Date.now() / 1000));
  const to = addWeeks(from, 1);
  const { data, error } = useWeekSignals(from, to);
  const r = useMemo(() => data ? report(data.signals, from, to) : null, [data, from, to]);
  const [open, setOpen] = useState<string | null>(null);
  const now = Date.now() / 1000;
  const inProgress = to > now;
  const dateFmt = (v: number) => new Date(v * 1000).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const methodName = (m: string) => t('m.' + m);
  const dayName = (d: string) => new Date(2026, 0, 4 + Number(d)).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-GB', { weekday: 'long' });
  const dur = (s: Signal) => s.outcome ? Math.round((s.outcome.exitTime - s.createdAt) / 60) : null;
  const fmtDur = (m: number | null) => m == null ? '—' : m < 60 ? t('wk.min', { n: m }) : t('wk.hours', { n: (m / 60).toFixed(1) });

  return (
    <div className="space-y-4">
      {/* כותרת ובחירת שבוע */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{t('wk.title')}</h1>
          <p className="text-sm text-ink-400"><span className="num">{dateFmt(from)} – {dateFmt(to - 1)}</span> · {inProgress ? t('wk.inProgress') : t('wk.done')}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={btnCls.ghost} onClick={() => setFrom(addWeeks(from, -1))}>{lang === 'he' ? '→' : '←'} {t('wk.prev')}</button>
          <button type="button" className={btnCls.ghost} onClick={() => setFrom(weekStart(now))} disabled={from === weekStart(now)}>{t('wk.thisWeek')}</button>
          <button type="button" className={btnCls.ghost} onClick={() => setFrom(addWeeks(from, 1))} disabled={inProgress}>{t('wk.next')} {lang === 'he' ? '←' : '→'}</button>
        </div>
      </div>

      {error && <Empty>{t('e.network')}</Empty>}
      {!r && !error && <Empty>{t('common.loading')}</Empty>}
      {r && r.total.n === 0 && (
        <Card><Empty>{t('wk.none')}</Empty>
          <p className="mt-2 text-center text-xs text-ink-400">{t('wk.noneWhy')}</p></Card>
      )}

      {r && r.total.n > 0 && (<>
        {/* סיכום במילים */}
        <Card>
          <p className="text-base leading-relaxed text-ink-100">
            {t('wk.sentence', { n: r.total.n, w: r.total.wins, l: r.total.losses, e: r.total.expired, o: r.open })}{' '}
            {r.total.n - r.open > 0 && <>{t('wk.sentence2')} <b className={cx('num', tone(r.total.r))}>{sign(r.total.r)}R</b> (<b className={cx('num', tone(r.total.pts))}>{sign(r.total.pts)}$</b> {t('wk.perOz')}).</>}
          </p>
          {r.total.n - r.open > 0 && <p className="mt-2 text-sm text-ink-300">{t('wk.lotExample', { v: '\u2066' + sign(r.total.pts * 10) + '$\u2069' })}</p>}
          <p className="mt-3 text-[11px] text-ink-400">{t('wk.disclaimer')}</p>
        </Card>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <Stat label={t('wk.signals')} value={r.total.n} />
          <Stat label={t('wk.wins')} value={<span className="text-bull">{r.total.wins}</span>} />
          <Stat label={t('wk.losses')} value={<span className="text-bear">{r.total.losses}</span>} />
          <Stat label={t('wk.expired')} value={r.total.expired} />
          <Stat label={t('fc.win')} value={r.total.winRate == null ? '—' : `${Math.round(r.total.winRate * 100)}%`} sub={r.total.wins + r.total.losses + r.total.expired < 20 ? t('wk.small') : undefined} />
          <Stat label={t('wk.totalR')} value={<span className={tone(r.total.r)}>{sign(r.total.r)}R</span>} sub={t('wk.maxDD', { v: fmt(r.maxDrawdownR) })} />
          <Stat label={t('wk.open')} value={r.open} sub={t('wk.lossStreak', { n: r.maxLossStreak })} />
        </div>

        {r.curve.length > 1 && <Card title={t('wk.curve')}><Curve points={r.curve} /></Card>}

        <div className="grid gap-4 xl:grid-cols-2">
          {/* אילו שיטות עבדו */}
          <Card title={t('wk.methods')} className="xl:col-span-2">
            <p className="mb-3 text-xs text-ink-400">{t('wk.methodsNote')}</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
                  <th className="py-2 text-start">{t('wk.method')}</th>
                  <th className="text-end">{t('wk.supported')}</th><th className="text-end">{t('fc.win')}</th><th className="text-end">R</th>
                  <th className="text-end">{t('wk.against')}</th><th className="text-end">{t('fc.win')}</th><th className="text-end">R</th>
                </tr></thead>
                <tbody className="num">
                  {r.methods.map(m => (
                    <tr key={m.key} className="border-b border-ink-800">
                      <td className="py-2 font-sans">{methodName(m.key)}</td>
                      <td className="text-end">{m.support.n}</td><td className="text-end">{m.support.winRate == null ? '—' : `${Math.round(m.support.winRate * 100)}%`}</td><td className={cx('text-end', tone(m.support.r))}>{m.support.n ? sign(m.support.r) : '—'}</td>
                      <td className="text-end text-ink-400">{m.against.n}</td><td className="text-end text-ink-400">{m.against.winRate == null ? '—' : `${Math.round(m.against.winRate * 100)}%`}</td><td className={cx('text-end', tone(m.against.r))}>{m.against.n ? sign(m.against.r) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title={t('wk.byHorizon')}>
            <table className="w-full text-sm">
              <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700"><th className="py-2 text-start">⏱</th><th className="text-end">{t('wk.signals')}</th><th className="text-end">TP / SL / ⌛</th><th className="text-end">{t('fc.win')}</th><th className="text-end">R</th></tr></thead>
              <tbody className="num">{[...(r.byKind.some(k => k.key === 'pick' && k.n) ? r.byKind.filter(k => k.n).map(k => ({ ...k, label: t('wk.kind.' + k.key) })) : []), ...r.byHorizon.filter(h => h.n).map(h => ({ ...h, label: t('h.' + h.key) }))].map(h => (
                <tr key={h.label} className={cx('border-b border-ink-800', (h.key === 'pick' || h.key === 'signal') && 'bg-gold-500/5')}><td className="py-2 font-sans">{h.label}</td><td className="text-end">{h.n}</td>
                  <td className="text-end"><span className="text-bull">{h.wins}</span> / <span className="text-bear">{h.losses}</span> / {h.expired}</td>
                  <td className="text-end">{h.winRate == null ? '—' : `${Math.round(h.winRate * 100)}%`}</td><td className={cx('text-end', tone(h.r))}>{sign(h.r)}</td></tr>
              ))}</tbody>
            </table>
          </Card>

          <Card title={t('wk.byDayDir')}>
            <table className="w-full text-sm">
              <tbody className="num">
                {[...r.byDirection.map(x => ({ ...x, label: x.key })), ...r.byDay.map(x => ({ ...x, label: dayName(x.key) }))].filter(x => x.n).map(x => (
                  <tr key={x.label} className="border-b border-ink-800"><td className="py-2 font-sans">{x.label}</td><td className="text-end">{x.n}</td>
                    <td className="text-end"><span className="text-bull">{x.wins}</span> / <span className="text-bear">{x.losses}</span> / {x.expired}</td>
                    <td className={cx('text-end', tone(x.r))}>{sign(x.r)}R</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>

        {(r.best || r.worst) && (
          <div className="grid gap-4 md:grid-cols-2">
            {[['wk.best', r.best], ['wk.worst', r.worst]].map(([k, s]) => s && typeof s !== 'string' && (
              <Card key={k as string} title={t(k as string)}>
                <div className="flex items-center justify-between"><span className="flex items-center gap-2"><DirBadge dir={s.direction} /> {t('h.' + s.horizon)}</span><b className={cx('num text-lg', tone(s.outcome!.pnlR))}>{sign(s.outcome!.pnlR)}R</b></div>
                <p className="num mt-2 text-xs text-ink-400">{fmtTime(s.createdAt, lang, true)} · {fmt(s.price)} → {fmt(s.outcome!.exitPrice)} ({sign(pnlPoints(s)!)}$)</p>
              </Card>
            ))}
          </div>
        )}

        {/* כל העסקאות */}
        <Card title={t('wk.all')}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
                <th className="py-2 text-start">{t('demo.time')}</th><th className="text-start">⏱</th><th className="text-start">{t('demo.side')}</th><th className="text-end">{t('demo.entry')}</th><th className="text-end">SL</th><th className="text-end">TP</th><th className="text-end">{t('demo.exit')}</th><th className="text-end">{t('j.result')}</th><th className="text-end">$/oz</th><th className="text-end">{t('wk.duration')}</th>
              </tr></thead>
              <tbody className="num">
                {[...r.signals].reverse().map(s => {
                  const pts = pnlPoints(s);
                  const sup = s.factors.filter(f => f.score * (s.direction === 'LONG' ? 1 : -1) >= 0.2).map(f => methodOf(f.key)).filter(Boolean) as string[];
                  return (<Fragment key={s.id}>
                    <tr className="cursor-pointer border-b border-ink-800 hover:bg-ink-800/40" onClick={() => setOpen(open === s.id ? null : s.id)}>
                      <td className="py-2">{fmtTime(s.createdAt, lang, true)}</td><td className="font-sans">{s.pick && <span title={t('pick.title')}>⭐ </span>}{t('h.' + s.horizon)}</td><td><DirBadge dir={s.direction} /></td>
                      <td className="text-end">{fmt(s.price)}</td><td className="text-end text-bear">{fmt(s.sl)}</td><td className="text-end text-bull">{fmt(s.tp)}</td>
                      <td className="text-end">{s.outcome ? fmt(s.outcome.exitPrice) : '—'}</td>
                      <td className="text-end font-sans">{s.outcome ? <span className={tone(s.outcome.pnlR)}>{t('fc.res.' + s.outcome.result)} <span className="num">({sign(s.outcome.pnlR)}R)</span></span> : <span className="text-ink-400">{t('fc.res.open')}</span>}</td>
                      <td className={cx('text-end', tone(pts))}>{pts == null ? '—' : sign(pts)}</td>
                      <td className="text-end font-sans text-xs text-ink-400">{fmtDur(dur(s))}</td>
                    </tr>
                    {open === s.id && (
                      <tr className="border-b border-ink-800 bg-ink-850/60"><td colSpan={10} className="px-3 py-2 font-sans text-xs text-ink-300">
                        {s.pick && <div className="mb-1 text-gold-300">⭐ {t('pick.title')}{s.waitReasons?.length ? ' — ' + t('pick.failed') + ': ' + s.waitReasons.map(w => tm(w)).join(' · ') : ''}</div>}
                        {t('fc.quality')}: <b className="num">{s.quality}</b> · R:R <b className="num">1:{fmt(s.rr, 1)}</b> · {t('wk.supportedBy')}: {sup.length ? [...new Set(sup)].map(methodName).join(', ') : '—'}
                      </td></tr>
                    )}
                  </Fragment>);
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-ink-400">{t('wk.clickRow')}</p>
        </Card>
      </>)}
    </div>
  );
}
