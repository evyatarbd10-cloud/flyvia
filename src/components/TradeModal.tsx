/* חלון עסקה: כל הנתונים שנשמרו בזמן הכניסה (צילום מצב קבוע), התוצאה, והניתוח האוטומטי אחרי הסגירה */
import { useEffect, useState, type ReactNode } from 'react';
import type { ForecastOutcome, StoredForecast, Factor } from '../../shared/types';
import type { Lesson } from '../../shared/research/types';
import { api, fmt, fmtTime } from '../api';
import { useI18n } from '../i18n';
import { DirBadge, cx } from './ui';

interface Detail {
  forecast: StoredForecast & { snapshot?: any }; outcome: (ForecastOutcome & { mfe?: number | null; mae?: number | null; mfeR?: number | null; maeR?: number | null }) | null; lesson: Lesson | null; strategy: string;
  pnl: { points: number; net: number; pct: number; netPct: number; lot010: number; lot010Net: number; cost: number } | null;
  durationMin: number | null; supporting: Factor[]; opposing: Factor[]; neutral: Factor[];
}

const sign = (v: number | null | undefined, d = 2) => v == null ? '—' : '⁦' + (v > 0 ? '+' : '') + fmt(v, d) + '⁩';
const tone = (v: number | null | undefined) => (v ?? 0) > 0 ? 'text-bull' : (v ?? 0) < 0 ? 'text-bear' : '';

export function TradeModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, tm, lang } = useI18n();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    if (!id) return;
    setD(null); setErr(false);
    api<Detail>(`/api/trades/${id}`).then(setD).catch(() => setErr(true));
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc); return () => removeEventListener('keydown', esc);
  }, [id, onClose]);
  if (!id) return null;
  const f = d?.forecast, o = d?.outcome, s = f?.snapshot, L = d?.lesson;
  const Row = ({ k, v, cls, raw }: { k: string; v: ReactNode; cls?: string; raw?: boolean }) => <div className="flex justify-between gap-3 border-b border-ink-800 py-1.5 text-sm"><span className="text-ink-400">{raw ? k : t(k)}</span><span className={cx('text-end', cls)}>{v}</span></div>;
  const Sec = ({ title, children }: { title: string; children: ReactNode }) => <section className="rounded-xl border border-ink-700/70 bg-ink-900/60 p-3"><h3 className="mb-2 text-xs font-semibold text-gold-300">{t(title)}</h3>{children}</section>;
  const factorList = (xs: Factor[], cls: string) => xs.length ? <ul className="space-y-0.5 text-sm">{xs.map(x => <li key={x.key} className="flex gap-2"><span className={cls}>{x.score > 0 ? '▲' : x.score < 0 ? '▼' : '•'}</span><span className="flex-1 text-ink-200">{tm({ key: x.key, p: x.p }, x.score)}</span><span className="num text-[10px] text-ink-500">{fmt(x.score, 2)}</span></li>)}</ul> : <p className="text-xs text-ink-500">—</p>;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-t-2xl border border-ink-700 bg-ink-950 shadow-2xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-ink-800 bg-ink-950/95 px-4 py-3 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            {f && <DirBadge dir={f.direction} size="lg" />}
            <b>{f ? t('h.' + f.horizon) : t('common.loading')}</b>
            {f?.pick && <span className="rounded bg-gold-500/15 px-2 py-0.5 text-[11px] text-gold-300">⭐ {t('pick.title')}</span>}
            {d && <span className="rounded bg-ink-800 px-2 py-0.5 text-[11px] text-ink-300">{t('td.version')}: <code>{d.strategy}</code></span>}
          </div>
          <button type="button" onClick={onClose} className="min-h-[40px] min-w-[40px] rounded-lg text-xl text-ink-300 hover:bg-ink-800" aria-label="close">×</button>
        </div>

        {err && <p className="p-4 text-sm text-bear">{t('td.error')}</p>}
        {f && d && (
          <div className="grid gap-3 p-4 md:grid-cols-2">
            {!s && <p className="rounded-lg border border-ink-700 bg-ink-800/50 px-3 py-2 text-xs text-ink-300 md:col-span-2">{t('td.noSnapshot')}</p>}

            <Sec title="td.trade">
              <Row k="td.opened" v={<span className="num">{fmtTime(f.createdAt, lang, true)}</span>} />
              <Row k="td.closed" v={<span className="num">{o ? fmtTime(o.exitTime, lang, true) : t('fc.res.open')}</span>} />
              <Row k="td.duration" v={d.durationMin == null ? '—' : d.durationMin < 60 ? t('td.min', { n: d.durationMin }) : t('td.hours', { n: fmt(d.durationMin / 60, 1) })} />
              <Row k="td.entry" v={<span className="num">{fmt(f.price)}</span>} />
              <Row k="td.exit" v={<span className="num">{o ? fmt(o.exitPrice) : '—'}</span>} />
              <Row k="td.sl" v={<span className="num text-bear">{fmt(f.sl)} <span className="text-ink-500">({fmt(Math.abs(f.price - (f.sl ?? f.price)))}$)</span></span>} />
              {f.tps ? f.tps.map((x, i) => <Row key={i} k={`TP${i + 1}`} raw v={<span className="num text-bull">{fmt(x)} <span className="text-ink-500">({fmt(Math.abs(x - f.price))}$)</span>{o?.tpHits != null && o.tpHits > i && <span className="ms-1">✓</span>}</span>} />)
                : <Row k="td.tp" v={<span className="num text-bull">{fmt(f.tp)} <span className="text-ink-500">({fmt(Math.abs((f.tp ?? f.price) - f.price))}$)</span></span>} />}
              {f.tps && <p className="py-1 text-[11px] text-ink-400">{t((f.beAt ?? 1) > 1 ? 'tp3.note2' : 'tp3.note', { n: f.beAt ?? 1 })}</p>}
              {f.trailStep ? <p className="py-1 text-[11px] text-ink-400">{t(f.trailNotify ? 'tr.notify' : 'tr.note', { n: f.beAt ?? 1, p: Math.round(f.trailStep * 10), p2: Math.round(f.trailStep * 20), d: fmt(f.trailStep) })}{o?.steps ? ` · ${t('tr.reached', { n: o.steps })}` : ''}</p> : null}
              <Row k="td.rr" v={<span className="num">1 : {fmt(f.rr, 2)}</span>} />
              <Row k="td.score" v={<span className="num">{f.quality}/100 · {fmt(f.score, 2)}</span>} />
              <Row k="td.closeReason" v={o ? (o.tpHits ? t('tp3.hits', { n: o.tpHits }) + (o.tpHits < 3 ? ' · ' + t(Math.abs(o.exitPrice - f.price) < 0.01 ? 'td.cr.be' : (o.steps ? 'td.cr.trail' : 'td.cr.expired')) : '') : t(o.result === 'tp' && o.tpHits === 0 ? 'td.cr.trail' : 'td.cr.' + o.result)) : '—'} cls={o ? tone(o.pnlR) : ''} />
            </Sec>

            <Sec title="td.pnl">
              {d.pnl ? <>
                <Row k="td.r" v={<span className="num">{sign(o!.pnlR)}R</span>} cls={tone(o!.pnlR)} />
                <Row k="td.perOz" v={<span className="num">{sign(d.pnl.points)}$</span>} cls={tone(d.pnl.points)} />
                <Row k="td.perOzNet" v={<span className="num">{sign(d.pnl.net)}$</span>} cls={tone(d.pnl.net)} />
                <Row k="td.pct" v={<span className="num">{sign(d.pnl.pct, 3)}% · {t('td.net')} {sign(d.pnl.netPct, 3)}%</span>} cls={tone(d.pnl.net)} />
                <Row k="td.lot" v={<span className="num">{sign(d.pnl.lot010)}$ · {t('td.net')} {sign(d.pnl.lot010Net)}$</span>} cls={tone(d.pnl.lot010Net)} />
                <Row k="td.mfe" v={<span className="num text-bull">{o?.mfe == null ? '—' : `${fmt(o.mfe)}$ · ${fmt(o.mfeR)}R`}</span>} />
                <Row k="td.mae" v={<span className="num text-bear">{o?.mae == null ? '—' : `${fmt(o.mae)}$ · ${fmt(o.maeR)}R`}</span>} />
                <p className="mt-1 text-[10px] text-ink-500">{t('td.costNote', { c: fmt(d.pnl.cost) })}</p>
              </> : <p className="text-xs text-ink-400">{t('td.open')}</p>}
            </Sec>

            {s?.candles?.t?.length > 5 && <Sec title="td.chart"><MiniChart s={s} f={f} exit={o?.exitPrice ?? null} /></Sec>}

            <Sec title="td.reason">
              {f.pick
                ? <><p className="mb-1 text-sm text-gold-200">{t('pick.why')}</p>{f.waitReasons.length ? <ul className="text-sm text-ink-200">{f.waitReasons.map((w, i) => <li key={i}>• {t('pick.failed')}: {tm(w)}</li>)}</ul> : <p className="text-sm text-bull">{t('pick.allPassed')}</p>}</>
                : <p className="text-sm text-ink-200">{t('td.reasonRegular', { q: f.quality, s: fmt(f.score, 2) })}</p>}
              {f.alternative && <p className="mt-2 text-xs text-ink-400">{t('fc.alt')}: {tm(f.alternative)}</p>}
            </Sec>

            <Sec title="td.supporting">{factorList(d.supporting, 'text-bull')}</Sec>
            <Sec title="td.opposing">{factorList(d.opposing, 'text-bear')}{d.neutral.length > 0 && <p className="mt-2 text-[11px] text-ink-500">{t('td.neutral')}: {d.neutral.map(x => tm({ key: x.key, p: x.p }, x.score)).join(' · ')}</p>}</Sec>

            {s && <Sec title="td.indicators">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-xs">
                  <thead className="text-ink-400"><tr className="border-b border-ink-700"><th className="py-1 text-start">TF</th><th className="text-start">{t('td.state')}</th><th className="text-end">RSI</th><th className="text-end">ATR</th><th className="text-end">MACD</th><th className="text-end">EMA20</th><th className="text-end">EMA50</th><th className="text-end">EMA200</th></tr></thead>
                  <tbody className="num">{Object.entries(s.tfs || {}).map(([tf, v]: [string, any]) => (
                    <tr key={tf} className="border-b border-ink-800"><td className="py-1 font-sans">{tf}</td><td className={cx('font-sans', v.state === 'bullish' ? 'text-bull' : v.state === 'bearish' ? 'text-bear' : 'text-ink-300')}>{t('state.' + v.state)}</td>
                      <td className="text-end">{fmt(v.rsi, 1)}</td><td className="text-end">{fmt(v.atr)}</td><td className="text-end">{fmt(v.macdHist)}</td><td className="text-end">{fmt(v.ema20)}</td><td className="text-end">{fmt(v.ema50)}</td><td className="text-end">{fmt(v.ema200)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Sec>}

            {s && <Sec title="td.market">
              <Row k="td.regimeTrend" v={s.regime ? t('rg.trend.' + s.regime.trend) : '—'} />
              <Row k="td.volatility" v={s.regime ? <>{t('rg.vol.' + s.regime.vol)}{s.atrPctl != null && <span className="num text-ink-500"> · {t('td.pctl', { p: Math.round(s.atrPctl * 100) })}</span>}</> : '—'} />
              <Row k="td.session" v={s.regime ? t('rg.session.' + s.regime.session) : '—'} />
              <Row k="td.eventRegime" v={s.regime ? t('rg.event.' + s.regime.event) : '—'} />
              <Row k="td.spread" v={<span className="num">{s.spread == null ? '—' : fmt(s.spread)}</span>} />
              <Row k="td.news" v={<span className="text-ink-400">{t('td.newsNA')}</span>} />
            </Sec>}

            {s && <Sec title="td.levels">
              {s.levels?.length ? <ul className="num space-y-0.5 text-sm">{s.levels.map((l: any, i: number) => <li key={i} className={l.kind === 'support' ? 'text-bull' : 'text-bear'}>{fmt(l.price)} <span className="font-sans text-xs text-ink-400">· {t(l.kind === 'support' ? 'td.support' : 'td.resistance')} · {t('td.touches', { n: l.touches })}</span></li>)}</ul> : <p className="text-xs text-ink-500">—</p>}
              {s.zones?.length > 0 && <p className="mt-2 text-[11px] text-ink-400">{s.zones.map((z: any) => `${z.type.toUpperCase()} ${z.dir > 0 ? '▲' : '▼'} ${fmt(z.bottom)}–${fmt(z.top)}`).join(' · ')}</p>}
              {s.fib && <p className="mt-1 text-[11px] text-ink-400">Fib: <span className="num">{fmt(s.fib.from)} → {fmt(s.fib.to)}</span></p>}
            </Sec>}

            <Sec title="td.lesson">
              {L ? <>
                <div className="mb-2 flex flex-wrap gap-1.5 text-[11px]">
                  {L.entryTiming && <Chip ok={L.entryTiming === 'ok'}>{t('td.timing.' + L.entryTiming)}</Chip>}
                  {L.againstHtf != null && <Chip ok={!L.againstHtf}>{t(L.againstHtf ? 'td.againstHtf' : 'td.withHtf')}</Chip>}
                  {L.stopVerdict && <Chip ok={L.stopVerdict === 'ok'}>{t('td.stop.' + L.stopVerdict, { v: fmt(L.stopAtr, 1) })}</Chip>}
                  {L.tpVerdict && <Chip ok={L.tpVerdict === 'ok'}>{t('td.tp.' + L.tpVerdict)}</Chip>}
                  {L.cause !== 'none' && <Chip ok={false}>{t('td.cause.' + L.cause)}</Chip>}
                </div>
                <ul className="space-y-0.5 text-sm text-ink-200">{L.notes.map((n, i) => <li key={i}>• {tm(n)}</li>)}</ul>
                <p className="mt-2 text-xs text-ink-400">{t('td.useful')}: <span className="text-bull">{L.useful.map(m => t('m.' + m)).join(', ') || '—'}</span> · {t('td.misleading')}: <span className="text-bear">{L.misleading.map(m => t('m.' + m)).join(', ') || '—'}</span></p>
                <p className="mt-1 text-[10px] text-ink-500">{t('td.lessonNote')}</p>
              </> : <p className="text-xs text-ink-400">{o ? t('td.noLesson') : t('td.lessonPending')}</p>}
            </Sec>
          </div>
        )}
      </div>
    </div>
  );
}

const Chip = ({ ok, children }: { ok: boolean; children: ReactNode }) => <span className={cx('rounded px-2 py-0.5', ok ? 'bg-bull/10 text-bull' : 'bg-bear/10 text-bear')}>{children}</span>;

/** גרף נרות קטן מצילום המצב (60 הנרות שלפני הכניסה) + קווי כניסה/סטופ/יעד/יציאה */
function MiniChart({ s, f, exit }: { s: any; f: StoredForecast; exit: number | null }) {
  const c = s.candles, n = c.t.length, W = 420, H = 170, pad = 4;
  const lines = [f.price, f.sl, ...(f.tps ?? [f.tp]), exit].filter((v): v is number => v != null);
  const hi = Math.max(...c.h, ...lines), lo = Math.min(...c.l, ...lines);
  const y = (v: number) => pad + (hi - v) / (hi - lo || 1) * (H - 2 * pad), bw = (W - 60) / n;
  const line = (v: number | null, color: string, dash = '') => v == null ? null : <g><line x1={0} x2={W} y1={y(v)} y2={y(v)} stroke={color} strokeDasharray={dash} strokeWidth={1} /><text x={W - 2} y={y(v) - 2} textAnchor="end" fontSize="9" fill={color}>{fmt(v)}</text></g>;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full" style={{ direction: 'ltr' }}>
      {c.t.map((_: number, i: number) => {
        const up = c.c[i] >= c.o[i], x = i * bw + bw / 2, col = up ? '#22c55e' : '#ef4444';
        return <g key={i}><line x1={x} x2={x} y1={y(c.h[i])} y2={y(c.l[i])} stroke={col} /><rect x={x - bw * 0.35} width={bw * 0.7} y={y(Math.max(c.o[i], c.c[i]))} height={Math.max(1, Math.abs(y(c.o[i]) - y(c.c[i])))} fill={col} /></g>;
      })}
      {line(f.price, '#d4af37')}{line(f.sl, '#ef4444', '4 3')}{(f.tps ?? [f.tp]).map((v, i) => <g key={i}>{line(v, '#22c55e', '4 3')}</g>)}{line(exit, '#94a3b8', '2 2')}
    </svg>
  );
}
