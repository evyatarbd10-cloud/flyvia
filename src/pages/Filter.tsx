/* Smart Trade Filter — מסך בקרה: מה אושר, מה נפסל ולמה, מה ממתין, מה הסינון חסך ומה פספס, בדיקה היסטורית, גרסאות וניהול סיכונים.
   כל המספרים מגיעים מהשרת — מהחלטות ותוצאות שנשמרו בפועל, אחרי עלויות. */
import { useState, type ReactNode } from 'react';
import type { Msg } from '../../shared/types';
import { ApiError, api, fmt, fmtTime, useResource } from '../api';
import { useI18n } from '../i18n';
import { Card, Empty, btnCls, cx } from '../components/ui';
import { AdminBox, Kpi, pct, sgn, tone, useAdmin } from './research/common';

const DC_CLS: Record<string, string> = { APPROVED: 'bg-bull/15 text-bull', WAITING: 'bg-gold-500/15 text-gold-300', REJECTED: 'bg-bear/10 text-bear', EXPIRED: 'bg-ink-700 text-ink-300' };
const CK_CLS: Record<string, string> = { fail: 'bg-bear/10 text-bear', wait: 'bg-gold-500/15 text-gold-300', na: 'bg-ink-800 text-ink-400', pass: 'bg-bull/10 text-bull' };

export function FilterPage() {
  const { t, lang } = useI18n();
  const { data: s, reload } = useResource<any>('/api/stf', ['stf', 'outcome', 'research']) as any;
  const [tab, setTab] = useState<'approved' | 'rejected' | 'expired'>('approved');
  if (!s) return <Empty>{t('common.loading')}</Empty>;
  const st = s.stats, P = s.active.params;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gold-500/30 bg-gold-500/5 p-3 text-sm text-ink-200">
        <p>{t('sf.intro')}</p>
        <p className="mt-1 text-xs text-gold-300">{t('sf.version', { v: s.active.id, thr: P.threshold })}</p>
        {s.mode === 'monitor' && <p className="mt-1 text-xs text-sky-300">{t('sf.monitor')}</p>}
      </div>

      <HaltBanner s={s} onDone={reload} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label={t('sf.k.approved')} value={st.approved.n + st.approvedOpen} sub={t('sf.k.approvedSub', { n: st.approved.n, r: sgn(st.approved.sumR) })} cls={tone(st.approved.sumR)} />
        <Kpi label={t('sf.k.rejected')} value={st.rejected.n} sub={t('sf.k.rejectedSub', { s: fmt(st.rejected.saved), m: fmt(st.rejected.missed) })} cls={tone(st.rejected.saved - st.rejected.missed)} />
        <Kpi label={t('sf.k.waiting')} value={s.waiting.length} />
        <Kpi label={t('sf.k.expired')} value={st.expired.n} sub={st.expired.n ? `${sgn(st.expired.sumR)}R` : undefined} />
        <Kpi label={t('sf.k.before')} value={st.before.n ? `${sgn(st.before.sumR)}R` : '—'} sub={st.before.n ? t('sf.k.ba', { n: st.before.n, a: sgn(st.before.avgR), s: sgn(st.before.sumR) }) : undefined} cls={tone(st.before.sumR)} />
        <Kpi label={t('sf.k.after')} value={st.after.n ? `${sgn(st.after.sumR)}R` : '—'} sub={st.after.n ? t('sf.k.ba', { n: st.after.n, a: sgn(st.after.avgR), s: sgn(st.after.sumR) }) : undefined} cls={tone(st.after.sumR)} />
      </div>
      <p className="-mt-2 text-[11px] text-ink-400">{t('sf.baNote')}</p>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('sf.current')}>
          {Object.keys(s.current).length ? (
            <div className="space-y-3">
              {Object.entries(s.current).map(([h, c]: [string, any]) => (
                <div key={h} className="rounded-lg border border-ink-700/60 p-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <b className="text-ink-100">{h.endsWith(':pick') ? '⭐ ' + t('h.' + h.split(':')[0]) : t('h.' + h)}</b>
                    <Dc d={c.decision} />
                    <span className="num text-ink-300">{t('sf.score', { v: c.score })}</span>
                    <span className="rounded bg-ink-800 px-1.5 py-0.5 text-[11px] text-ink-200">{t('rgs.' + c.regime.regime)}</span>
                    <span className="text-[11px] text-ink-500">{fmtTime(c.at, lang, true)}</span>
                  </div>
                  <ScoreBar v={c.score} thr={P.threshold} />
                  <div className="mt-1.5 flex flex-wrap gap-1">{c.checks.filter((x: any) => x.id !== 'score').map((x: any) => <Ck key={x.id} c={x} />)}</div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-400">{Object.entries(c.components).map(([k, v]: [string, any]) => <span key={k}>{t('cp.' + k)}: <span className="num text-ink-200">{Math.round(v * 100)}</span></span>)}</div>
                </div>
              ))}
            </div>
          ) : <Empty>{t('sf.noCurrent')}</Empty>}
        </Card>

        <div className="space-y-4">
          <Card title={t('sf.waitingNow')}>
            {s.waiting.length ? <ul className="space-y-1.5 text-sm">{s.waiting.map((w: any) => (
              <li key={w.h} className="flex flex-wrap items-center gap-2"><b>{t('h.' + w.h)}</b><Dir d={w.rec.dir} /><span className="num">{fmt(w.rec.price)}</span>
                <span className="text-gold-300">{t('sf.missing', { x: w.rec.waits.map((x: string) => t('ck.' + x)).join(', ') })}</span>
                <span className="text-[11px] text-ink-400">{t('sf.waitBars', { b: w.bars + 1, max: w.max })}</span></li>))}</ul> : <Empty>{t('sf.none')}</Empty>}
          </Card>
          <Card title={t('sf.news')}>
            {!s.news.enabled ? <p className="text-sm text-ink-400">{t('sf.newsOff')}</p>
              : !s.news.ok ? <p className="text-sm text-gold-300">{t('sf.newsErr', { e: s.news.error || '—' })}</p>
              : s.news.upcoming.length ? <ul className="space-y-1 text-sm">{s.news.upcoming.map((e: any, i: number) => <li key={i} className="flex gap-2"><span className="num text-ink-400">{fmtTime(e.time, lang, true)}</span><span dir="ltr" className="text-ink-100">{e.title}</span></li>)}</ul>
              : <p className="text-sm text-ink-400">{t('sf.newsNone')}</p>}
            <p className="mt-2 text-[11px] text-ink-500">{t('sf.newsRule', { m: P.newsMin })}</p>
          </Card>
        </div>
      </div>

      <Card title={<div className="flex flex-wrap gap-1">{(['approved', 'rejected', 'expired'] as const).map(k => <button key={k} type="button" onClick={() => setTab(k)} className={cx('rounded-lg px-3 py-1 text-sm', tab === k ? 'bg-gold-500/20 text-gold-200' : 'text-ink-300 hover:bg-ink-800')}>{t('sf.tab.' + k)} <span className="num text-ink-400">({s[k].length})</span></button>)}</div>}>
        <Decisions rows={s[tab]} />
      </Card>

      <Card title={t('sf.filters')}>
        <p className="mb-2 text-[11px] text-ink-400">{t('sf.filtersNote')}</p>
        {st.filters.length ? (
          <Table head={['', t('sf.f.n'), t('sf.f.sole'), t('sf.f.win'), t('sf.f.saved'), t('sf.f.missed'), t('sf.f.net')]}
            rows={st.filters.map((f: any) => [t('ck.' + f.id), f.n, f.sole, pct(f.win, 0), <span className="text-bull">{fmt(f.saved)}</span>, <span className="text-bear">{fmt(f.missed)}</span>, <span className={tone(f.saved - f.missed)}>{sgn(f.saved - f.missed)}</span>])} />
        ) : <Empty>{t('sf.none')}</Empty>}
      </Card>

      <History s={s} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('sf.regimes')}>
          <h3 className="mb-1 text-xs font-semibold text-gold-300">{t('sf.regimesLive')}</h3>
          <Table head={['', t('sf.tab.approved'), 'R', t('sf.tab.rejected'), 'R']} rows={st.regimes.map((g: any) => [t('rgs.' + g.regime), g.n, <span className={tone(g.sumR)}>{g.n ? sgn(g.avgR) : '—'}</span>, g.shadow.n, <span className={tone(g.shadow.sumR)}>{g.shadow.n ? sgn(g.shadow.avgR) : '—'}</span>])} />
          {s.study && <>
            <h3 className="mb-1 mt-3 text-xs font-semibold text-gold-300">{t('sf.regimesHist')}</h3>
            <Table head={['', 'n', t('sf.f.win'), 'R']} rows={s.study.regimes.map((g: any) => [t('rgs.' + g.regime), g.seg.test.n, pct(g.seg.test.win, 0), <span className={tone(g.seg.test.avgR)}>{sgn(g.seg.test.avgR, 3)}</span>])} />
          </>}
        </Card>
        <Card title={t('sf.lift')}>
          {s.study ? (() => {
            const v = s.study.methodLift.filter((x: any) => x.validated);
            return v.length ? <Table head={[t('sf.regime'), '', t('sf.seg.train'), t('sf.seg.val')]} rows={v.map((x: any) => [t('rgs.' + x.regime), t('m.' + x.method), <span className={tone(x.train)}>{sgn(x.train, 3)}</span>, <span className={tone(x.val)}>{sgn(x.val, 3)}</span>])} /> : <Empty>{t('sf.liftNone')}</Empty>;
          })() : <Empty>{t('sf.noStudy')}</Empty>}
          <p className="mt-2 text-[11px] text-ink-500">{t('sf.liftNote')}</p>
        </Card>
      </div>

      <Versions s={s} onDone={reload} />

      <Card title={t('sf.reviews')}>
        <p className="mb-2 text-[11px] text-ink-400">{t('sf.reviewsNote')}</p>
        <div className="mb-3 flex flex-wrap gap-2">{Object.entries(st.reviews.verdicts).map(([k, n]: [string, any]) => <span key={k} className="rounded-lg bg-ink-800 px-2 py-1 text-xs text-ink-200">{t('rv.' + k)}: <b className="num">{n}</b></span>)}</div>
        <p className="text-sm text-ink-300">{t('sf.rv.timing', { e: st.reviews.timing.early, l: st.reviews.timing.late, o: st.reviews.timing.ok })}</p>
        {st.reviews.misleading.length > 0 && <p className="mt-1 text-sm text-ink-300">{t('sf.rv.misl')}: {st.reviews.misleading.map(([m, n]: [string, number]) => `${t('m.' + m)} (${n})`).join(' · ')}</p>}
        {s.reviews.length > 0 && <ul className="mt-3 space-y-1.5 text-xs">{s.reviews.slice(0, 15).map((r: any) => <li key={r.id} className="border-t border-ink-800 pt-1.5"><ReviewLine r={r} /></li>)}</ul>}
      </Card>

      <Card title={t('sf.analysis')}>
        <div className="grid gap-4 xl:grid-cols-3">
          <div>
            <h3 className="mb-1 text-xs font-semibold text-gold-300">{t('sf.hours')}</h3>
            {st.hours.length ? <Table head={['', 'n', 'R']} rows={st.hours.filter((h: any) => h.n).map((h: any) => [`${String(h.h).padStart(2, '0')}:00`, h.n, <span className={tone(h.sumR)}>{sgn(h.avgR)}</span>])} /> : <Empty>{t('sf.none')}</Empty>}
          </div>
          <div>
            <h3 className="mb-1 text-xs font-semibold text-gold-300">{t('sf.combos')}</h3>
            {st.combos.length ? <Table head={['', 'n', 'R']} rows={st.combos.map((c: any) => [<span className="text-[11px]">{c.k.split('+').map((m: string) => t('m.' + m).split(' (')[0]).join(' + ')}</span>, c.n, <span className={tone(c.avgR)}>{sgn(c.avgR)}</span>])} /> : <Empty>{t('sf.none')}</Empty>}
          </div>
          <div>
            <h3 className="mb-1 text-xs font-semibold text-gold-300">{t('sf.suggest')}</h3>
            {s.suggestions.length ? <ul className="space-y-1.5 text-sm text-ink-200">{s.suggestions.map((m: Msg, i: number) => <li key={i}>• {t(m.key, fixP(m.p, t))}</li>)}</ul> : <p className="text-sm text-ink-400">{t('sf.noSuggest')}</p>}
            <p className="mt-2 text-[11px] text-ink-500">{t('sf.suggestNote')}</p>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('sf.risk')}>
          <p className="text-sm text-ink-200">{t('sf.riskText', { d: s.limits.maxDailyLossR, c: s.limits.maxConsecLosses, r: s.limits.degradeR, n: s.limits.degradeN })}</p>
        </Card>
        <Card title={t('sf.days')}>
          {s.days.length ? <ul className="space-y-1 text-sm">{s.days.map((d: any) => <li key={d.d} className="flex gap-3"><span className="num text-ink-400">{d.d}</span><span className="text-ink-200">{t('sf.d.evals', { a: d.c.APPROVED ?? 0, w: d.c.WAITING ?? 0, r: d.c.REJECTED ?? 0, e: d.c.EXPIRED ?? 0 })}</span></li>)}</ul> : <Empty>{t('sf.none')}</Empty>}
        </Card>
      </div>
    </div>
  );
}

/** פרמטרים של הצעה: מזהה מסנן / מצב שוק → שם מתורגם */
const fixP = (p: Msg['p'], t: (k: string) => string) => p ? Object.fromEntries(Object.entries(p).map(([k, v]) => [k, k === 'id' ? t('ck.' + v) : k === 'g' ? t('rgs.' + v) : v])) : p;

const Dc = ({ d }: { d: string }) => { const { t } = useI18n(); return <span className={cx('whitespace-nowrap rounded px-2 py-0.5 text-[11px]', DC_CLS[d])}>{t('dc.' + d)}</span>; };
const Dir = ({ d }: { d: number }) => <span className={cx('text-xs font-bold', d === 1 ? 'text-bull' : 'text-bear')}>{d === 1 ? 'BUY' : 'SELL'}</span>;
function Ck({ c }: { c: any }) {
  const { t } = useI18n();
  return <span title={c.p ? JSON.stringify(c.p) : undefined} className={cx('rounded px-1.5 py-0.5 text-[10px]', CK_CLS[c.status])}>{c.status === 'pass' ? '✓' : c.status === 'fail' ? '✕' : c.status === 'wait' ? '⏳' : '?'} {t('ck.' + c.id)}</span>;
}
const ScoreBar = ({ v, thr }: { v: number; thr: number }) => (
  <div className="relative mt-1.5 h-2 overflow-hidden rounded-full bg-ink-700" dir="ltr">
    <div className={cx('h-full rounded-full', v >= thr ? 'bg-bull' : 'bg-gold-500')} style={{ width: `${v}%` }} />
    <div className="absolute top-0 h-full w-0.5 bg-ink-100" style={{ left: `${thr}%` }} />
  </div>
);

function Table({ head, rows }: { head: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-[11px] text-ink-400">{head.map((h, i) => <th key={i} className="px-1.5 py-1 text-start font-normal">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-ink-800">{r.map((c, j) => <td key={j} className="num px-1.5 py-1">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

function Decisions({ rows }: { rows: any[] }) {
  const { t, lang } = useI18n();
  if (!rows.length) return <Empty>{t('sf.none')}</Empty>;
  return (
    <Table head={[t('sf.col.time'), t('sf.col.h'), t('sf.col.dir'), t('sf.col.price'), t('sf.col.score'), t('sf.col.regime'), t('sf.col.why'), t('sf.col.res'), t('sf.col.review')]}
      rows={rows.map(r => [
        <span className="text-[11px] text-ink-400">{fmtTime(r.at, lang, true)}</span>,
        <span>{r.source === 'pick' ? '⭐ ' : r.source === 'strategy' ? '⚗ ' : ''}{t('h.' + r.horizon)}</span>,
        <Dir d={r.dir} />, fmt(r.price), r.score,
        <span className="text-[11px]">{t('rgs.' + r.regime)}</span>,
        <div className="flex max-w-[280px] flex-wrap gap-1">
          {r.decision === 'EXPIRED' && r.why && <span className="text-[11px] text-ink-300">{t('sf.why.' + r.why)}</span>}
          {(r.decision === 'APPROVED' ? [] : [...r.fails.map((id: string) => ({ id, status: 'fail' })), ...r.waits.map((id: string) => ({ id, status: 'wait' }))]).map((c: any) => <Ck key={c.id + c.status} c={c} />)}
          {r.decision === 'APPROVED' && r.waitedBars ? <span className="text-[11px] text-gold-300">⏳ {r.waitedBars}</span> : null}
        </div>,
        r.netR == null ? <span className="text-ink-400">{t('sf.open')}</span> : <span className={tone(r.netR)}>{sgn(r.netR)}</span>,
        r.review ? <span className="text-[11px]">{t('rv.' + r.review.verdict)}</span> : '—',
      ])} />
  );
}

function ReviewLine({ r }: { r: any }) {
  const { t, lang } = useI18n();
  const parts = [t('rv.timing.' + r.timing), r.regimeFit ? t('rv.regimeFit') : t('rv.regimeMis')];
  if (r.waitBetterR != null) parts.push(t('rv.wait', { r: fmt(r.waitBetterR) }));
  if (r.misleading.length) parts.push(t('rv.misleading', { x: r.misleading.map((m: string) => t('m.' + m).split(' (')[0]).join(', ') }));
  if (r.missing.length) parts.push(t('rv.missing', { x: r.missing.map((m: string) => t('rv.miss.' + m)).join(', ') }));
  return <span><span className="num text-ink-500">{fmtTime(r.at, lang, true)}</span> · {t('h.' + r.horizon)} · <b className={tone(r.netR)}>{sgn(r.netR)}R</b> · <b className="text-ink-100">{t('rv.' + r.verdict)}</b> — <span className="text-ink-300">{parts.join(' · ')}</span></span>;
}

function HaltBanner({ s, onDone }: { s: any; onDone: () => void }) {
  const { t, lang } = useI18n();
  const { token } = useAdmin();
  const [err, setErr] = useState<string | null>(null);
  const h = s.halt;
  if (!h.active) return null;
  const resume = async () => { try { await api('/api/stf/resume', { method: 'POST', headers: { 'x-admin-token': token } }); onDone(); } catch (e) { setErr(t(e instanceof ApiError ? e.code : 'e.network')); } };
  return (
    <div className="rounded-xl border border-bear/40 bg-bear/10 p-3 text-sm">
      <p className="font-semibold text-bear">{t('sf.halt', { r: t('hr.' + h.reason, h.p) })}</p>
      <p className="mt-1 text-ink-200">{h.until ? t('sf.halt.until', { t: fmtTime(h.until, lang, true) }) : t('sf.halt.manual')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2"><AdminBox configured={s.adminConfigured} /><button type="button" className={btnCls.ghost} onClick={resume}>{t('sf.resume')}</button>{err && <span className="text-xs text-bear">{err}</span>}</div>
    </div>
  );
}

const M = ({ m }: { m: any }) => { const { t } = useI18n(); return <span className={tone(m.sumR)}>{t('sf.m', { n: m.n, w: pct(m.win, 0), a: sgn(m.avgR, 3), s: sgn(m.sumR, 1), pf: m.pf == null ? '—' : fmt(m.pf) })}</span>; };

function History({ s }: { s: any }) {
  const { t } = useI18n();
  const S = s.study;
  if (!S) return <Card title={t('sf.hist')}><Empty>{t('sf.noStudy')}</Empty></Card>;
  const segs = ['train', 'val', 'test'] as const;
  return (
    <Card title={t('sf.hist')}>
      <p className="mb-2 text-[11px] text-ink-400">{t('sf.histNote', { tfs: S.tfs.map((x: any) => `${t('h.' + x.horizon)}: ${x.bars.toLocaleString()}`).join(' · '), c: fmt(S.cost) })}</p>
      <Table head={['', ...segs.map(g => t('sf.seg.' + g))]} rows={S.compare.map((c: any) => [<b className="text-ink-100">{t('sf.pol.' + c.policy)}</b>, ...segs.map(g => <span className="text-[11px]"><M m={c.seg[g]} /></span>)])} />
      <h3 className="mb-1 mt-4 text-xs font-semibold text-gold-300">{t('sf.abl')}</h3>
      <p className="mb-1 text-[11px] text-ink-400">{t('sf.ablNote')}</p>
      <Table head={['', ...segs.map(g => `ΔR ${t('sf.seg.' + g)}`), '']} rows={S.ablation.filter((a: any) => a.verdict !== 'inactive').map((a: any) => [
        <span>{t('ck.' + a.id)} <span className="text-[10px] text-ink-500">{t('sf.rejShare', { p: pct(a.rejectShare, 0) })}</span></span>,
        ...segs.map(g => <span className={tone(-a.seg[g].dR)}>{sgn(a.seg[g].dR, 1)} <span className="text-[10px] text-ink-500">({a.seg[g].dn > 0 ? '+' : ''}{a.seg[g].dn})</span></span>),
        t('sf.v.' + a.verdict)])} />
      <h3 className="mb-1 mt-4 text-xs font-semibold text-gold-300">{t('sf.grid')}</h3>
      <Table head={['', ...segs.map(g => t('sf.seg.' + g))]} rows={S.grid.map((g: any) => [<b className={g.thr === s.active.params.threshold ? 'text-gold-300' : ''}>{g.thr}</b>, ...segs.map(k => <span className="text-[11px]"><M m={g.seg[k]} /></span>)])} />
    </Card>
  );
}

function Versions({ s, onDone }: { s: any; onDone: () => void }) {
  const { t, lang } = useI18n();
  const { token } = useAdmin();
  const [err, setErr] = useState<string | null>(null);
  const post = async (path: string, body?: any) => {
    setErr(null);
    try { await api(path, { method: 'POST', headers: { 'x-admin-token': token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); onDone(); }
    catch (e) { setErr(t(e instanceof ApiError ? (e.code.startsWith('sf.') ? e.code.replace('sf.', 'sf.e.') : e.code) : 'e.network')); }
  };
  const p = s.proposal, P = s.study?.proposal;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={t('sf.proposal')}>
        {p ? <>
          <p className="text-sm text-ink-200">{t('sf.prop.text', { thr: p.threshold, w: Object.keys(p.weights || {}).length ? t('sf.prop.w') : '', a: sgn(p.hist.vsActive.train, 1), b: sgn(p.hist.vsActive.val, 1), c: sgn(p.hist.vsActive.test, 1) })}</p>
          <p className="mt-1 text-sm text-ink-300">{t('sf.prop.live', { n: p.live.n, min: s.limits.demoMin, an: p.live.active.n, as: sgn(p.live.active.sumR), pn: p.live.proposal.n, ps: sgn(p.live.proposal.sumR) })}</p>
          <p className={cx('mt-1 text-sm', p.live.ready ? 'text-bull' : 'text-gold-300')}>{p.live.ready ? t('sf.prop.ready') : t('sf.prop.testing')}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2"><AdminBox configured={s.adminConfigured} /><button type="button" disabled={!p.live.ready} className={cx(btnCls.ghost, !p.live.ready && 'opacity-40')} onClick={() => post('/api/stf/approve')}>{t('sf.approve')}</button></div>
        </> : <p className="text-sm text-ink-300">{P && !P.ok ? t('sf.prop.reason.' + P.reason) : t('sf.prop.none')}</p>}
        {err && <p className="mt-1 text-xs text-bear">{err}</p>}
      </Card>
      <Card title={t('sf.versions')}>
        <ul className="space-y-1.5 text-sm">{[...s.versions].reverse().map((v: any) => (
          <li key={v.id} className="flex flex-wrap items-center gap-2">
            <b className="text-ink-100">{v.id}</b>
            <span className="text-ink-300">{t(v.note.key, v.note.p)} · {t('sf.score', { v: v.params.threshold })}</span>
            {v.createdAt > 0 && <span className="text-[11px] text-ink-500">{fmtTime(v.createdAt, lang, true)}</span>}
            {v.id === s.active.id ? <span className="rounded bg-bull/15 px-2 py-0.5 text-[11px] text-bull">{t('sf.activeV')}</span>
              : <button type="button" className="text-xs text-gold-300 underline" onClick={() => post('/api/stf/rollback', { id: v.id })}>{t('sf.rollback')}</button>}
          </li>))}</ul>
      </Card>
    </div>
  );
}
