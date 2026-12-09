/* רכיבים משותפים לעמודי המחקר */
import { useState, type ReactNode } from 'react';
import type { StrategyStatus } from '../../../shared/research/types';
import { ApiError, api, fmt } from '../../api';
import { useI18n } from '../../i18n';
import { btnCls, cx, inputCls } from '../../components/ui';

export const pct = (v: number | null | undefined, d = 1) => v == null ? '—' : `${(v * 100).toFixed(d)}%`;
export const sgn = (v: number | null | undefined, d = 2) => v == null || !isFinite(v) ? '—' : '⁦' + (v > 0 ? '+' : '') + fmt(v, d) + '⁩';
export const tone = (v: number | null | undefined) => (v ?? 0) > 0 ? 'text-bull' : (v ?? 0) < 0 ? 'text-bear' : 'text-ink-300';

/** "bos+ema|vol2|exh2.5" → [גוף, מסננים] */
const splitFilters = (k: string) => { const [main, ...fs] = k.split('|'); return { main, fs: fs.map(f => f.startsWith('vol') ? { key: 'rf.vol', x: f.slice(3) } : { key: 'rf.exh', x: f.slice(3) }) }; };

export function comboText(k: string, t: (k: string, p?: Record<string, string | number>) => string) {
  const { main, fs } = splitFilters(k);
  const [body, regime] = main.split('@'), ordered = body.includes('>');
  return body.split(ordered ? '>' : '+').map(m => t('rm.' + m)).join(ordered ? ' → ' : ' + ') + (regime ? ` [${t('rg.' + regime.replace(':', '.'))}]` : '') + fs.map(f => ` [${t(f.key, { x: f.x })}]`).join('');
}

/** "sweep>choch>fvg@trend:up" → שמות שיטות, סדר ומצב שוק */
export function ComboLabel({ k }: { k: string }) {
  const { t } = useI18n();
  const { main, fs } = splitFilters(k);
  const [body, regime] = main.split('@');
  const ordered = body.includes('>');
  const parts = body.split(ordered ? '>' : '+');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {parts.map((m, i) => <span key={i} className="inline-flex items-center gap-1">{i > 0 && <span className="text-ink-500">{ordered ? '→' : '+'}</span>}<span className="rounded bg-ink-800 px-1.5 py-0.5 text-[11px] text-ink-100">{t('rm.' + m)}</span></span>)}
      {regime && <span className="rounded bg-gold-500/10 px-1.5 py-0.5 text-[10px] text-gold-300">{t('rg.' + regime.replace(':', '.'))}</span>}
      {fs.map((f, i) => <span key={'f' + i} className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-300">{t(f.key, { x: f.x })}</span>)}
    </span>
  );
}

const ST_CLS: Record<StrategyStatus, string> = {
  rejected: 'bg-bear/10 text-bear', research: 'bg-ink-700 text-ink-200', forward: 'bg-sky-500/15 text-sky-300',
  awaiting_approval: 'bg-gold-500/15 text-gold-300', active: 'bg-bull/15 text-bull', retired: 'bg-ink-800 text-ink-400',
};
export function StatusBadge({ s }: { s: StrategyStatus }) {
  const { t } = useI18n();
  return <span className={cx('whitespace-nowrap rounded px-2 py-0.5 text-[11px]', ST_CLS[s])}>{t('st2.' + s)}</span>;
}

/** מפתח מנהל (נשמר רק בדפדפן הזה). נדרש לאישור/החזרה/הפעלת מחזור — האתר ציבורי */
export function useAdmin() {
  const [token, setToken] = useState(() => localStorage.getItem('goldai-admin') || '');
  const save = (v: string) => { localStorage.setItem('goldai-admin', v); setToken(v); };
  const call = <T,>(path: string) => api<T>(path, { method: 'POST', headers: { 'x-admin-token': token } });
  return { token, save, call };
}

export function AdminBox({ configured, onOk }: { configured: boolean; onOk?: () => void }) {
  const { t } = useI18n();
  const { token, save } = useAdmin();
  const [v, setV] = useState(token);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!configured) return <p className="text-xs text-ink-400">{t('lab.noAdmin')}</p>;
  const check = async () => {
    save(v.trim());
    try { await api('/api/research/admin-check', { headers: { 'x-admin-token': v.trim() } }); setMsg({ ok: true, text: t('lab.adminOk') }); onOk?.(); }
    catch (e) { setMsg({ ok: false, text: t(e instanceof ApiError ? e.code : 'e.network') }); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="password" autoComplete="off" className={cx(inputCls, 'max-w-[220px] text-sm')} placeholder={t('lab.adminPh')} value={v} onChange={e => setV(e.target.value)} />
      <button type="button" className={btnCls.ghost} onClick={check}>{t('lab.adminSave')}</button>
      {msg && <span className={cx('text-xs', msg.ok ? 'text-bull' : 'text-bear')}>{msg.text}</span>}
    </div>
  );
}

/** עקומת R מצטברת; צבע לפי קטע: אימון / אימות / בדיקה */
export function SegCurve({ points, h = 150 }: { points: { t: number; r: number; seg: number }[]; h?: number }) {
  if (points.length < 2) return null;
  const W = 600, pad = 6;
  const rs = points.map(p => p.r), lo = Math.min(0, ...rs), hi = Math.max(0, ...rs);
  const x = (i: number) => pad + i / (points.length - 1) * (W - 2 * pad), y = (v: number) => pad + (hi - v) / (hi - lo || 1) * (h - 2 * pad);
  const cols = ['#94a3b8', '#d4af37', '#22c55e'];
  return (
    <svg viewBox={`0 0 ${W} ${h}`} className="w-full" style={{ height: h, direction: 'ltr' }}>
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="#334155" strokeDasharray="3 3" />
      {points.slice(1).map((p, i) => <line key={i} x1={x(i)} x2={x(i + 1)} y1={y(points[i].r)} y2={y(p.r)} stroke={cols[p.seg]} strokeWidth={1.8} />)}
    </svg>
  );
}

export function Legend() {
  const { t } = useI18n();
  return <div className="flex flex-wrap gap-3 text-[11px] text-ink-400">{[['#94a3b8', 'lab.seg.train'], ['#d4af37', 'lab.seg.val'], ['#22c55e', 'lab.seg.test']].map(([c, k]) => <span key={k} className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-4" style={{ background: c }} />{t(k)}</span>)}</div>;
}

export const Kpi = ({ label, value, sub, cls }: { label: ReactNode; value: ReactNode; sub?: ReactNode; cls?: string }) => (
  <div className="rounded-xl border border-ink-700/70 bg-ink-850/90 p-3"><div className="text-[11px] text-ink-400">{label}</div><div className={cx('num mt-1 text-xl font-bold', cls)}>{value}</div>{sub && <div className="mt-0.5 text-[11px] text-ink-400">{sub}</div>}</div>
);
