/* רכיבי ממשק בסיסיים */
import type { ReactNode } from 'react';
import type { Forecast, TF } from '../../shared/types';
import { TFS } from '../../shared/types';
import { useI18n } from '../i18n';
import { fmt } from '../api';
import { ALL_LAYERS, type Layer } from './CandleChart';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Card({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('min-w-0 rounded-2xl border border-ink-700/80 bg-ink-850/90 shadow-[0_1px_0_rgba(255,255,255,0.03)_inset] animate-fadeIn', className)}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-3 border-b border-ink-700/70 px-4 py-3">
          <h2 className="text-sm font-semibold tracking-wide text-ink-200">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'up' | 'down' | 'gold' }) {
  return (
    <div className="rounded-xl bg-ink-800/80 px-3 py-2.5">
      <div className="text-[11px] text-ink-400">{label}</div>
      <div className={cx('num mt-0.5 text-lg font-semibold', tone === 'up' && 'text-bull', tone === 'down' && 'text-bear', tone === 'gold' && 'text-gold-400')}>{value}</div>
      {sub && <div className="text-[11px] text-ink-400">{sub}</div>}
    </div>
  );
}

export function TfSelect({ value, onChange, options = [...TFS] }: { value: TF; onChange: (tf: TF) => void; options?: TF[] }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1 rounded-xl bg-ink-800 p-1" role="tablist">
      {options.map(tf => (
        <button key={tf} type="button" onClick={() => onChange(tf)} role="tab" aria-selected={tf === value}
          className={cx('num min-h-[32px] rounded-lg px-2.5 text-xs font-semibold transition', tf === value ? 'bg-gold-500 text-ink-950' : 'text-ink-300 hover:bg-ink-700 hover:text-ink-100')}>
          {t('tf.' + tf)}
        </button>
      ))}
    </div>
  );
}

export function LayerToggles({ layers, onChange }: { layers: Set<Layer>; onChange: (s: Set<Layer>) => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-1.5">
      {ALL_LAYERS.map(l => (
        <button key={l} type="button" onClick={() => { const n = new Set(layers); n.has(l) ? n.delete(l) : n.add(l); onChange(n); }}
          className={cx('rounded-full border px-2.5 py-1 text-[11px] font-medium transition', layers.has(l) ? 'border-gold-600 bg-gold-500/15 text-gold-300' : 'border-ink-600 text-ink-400 hover:text-ink-200')}>
          {t('layer.' + l)}
        </button>
      ))}
    </div>
  );
}

export function DirBadge({ dir, size = 'md' }: { dir: Forecast['direction']; size?: 'md' | 'lg' }) {
  const tone = dir === 'LONG' ? 'bg-bull/15 text-bull ring-bull/40' : dir === 'SHORT' ? 'bg-bear/15 text-bear ring-bear/40' : 'bg-ink-700 text-ink-300 ring-ink-500';
  return <span className={cx('num inline-flex items-center gap-1 rounded-lg font-bold ring-1', tone, size === 'lg' ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-xs')}>{dir === 'LONG' ? '▲' : dir === 'SHORT' ? '▼' : '◆'} {dir}</span>;
}

export function StateBadge({ state }: { state: 'bullish' | 'bearish' | 'range' }) {
  const { t } = useI18n();
  const tone = state === 'bullish' ? 'text-bull bg-bull/10' : state === 'bearish' ? 'text-bear bg-bear/10' : 'text-gold-300 bg-gold-500/10';
  return <span className={cx('rounded-lg px-2.5 py-1 text-sm font-bold', tone)}>{state === 'bullish' ? '▲ ' : state === 'bearish' ? '▼ ' : '↔ '}{t('state.' + state)}</span>;
}

export function QualityBar({ value, muted }: { value: number; muted?: boolean }) {
  const color = muted ? 'bg-ink-500' : value >= 70 ? 'bg-bull' : value >= 55 ? 'bg-gold-500' : 'bg-ink-400';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-700"><div className={cx('h-full rounded-full transition-all duration-700', color)} style={{ width: `${value}%` }} /></div>
      <span className="num text-xs text-ink-300">{value}</span>
    </div>
  );
}

export const Price = ({ v, d = 2, className }: { v: number | null | undefined; d?: number; className?: string }) => <span className={cx('num', className)}>{fmt(v, d)}</span>;

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-6 text-center text-sm text-ink-400">{children}</div>;
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-ink-300">
      <span>{label}</span>
      {children}
      {hint && <span className="text-[11px] text-ink-400">{hint}</span>}
    </label>
  );
}

export const inputCls = 'num min-h-[40px] w-full rounded-lg border border-ink-600 bg-ink-900 px-3 text-[15px] text-ink-100 outline-none transition focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20';
export const btnCls = {
  gold: 'min-h-[40px] rounded-lg bg-gradient-to-b from-gold-400 to-gold-600 px-4 text-sm font-bold text-ink-950 shadow hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed',
  ghost: 'min-h-[36px] rounded-lg border border-ink-600 px-3 text-xs font-semibold text-ink-200 hover:border-gold-600 hover:text-gold-300 disabled:opacity-50',
  buy: 'min-h-[44px] flex-1 rounded-lg text-sm font-bold transition',
};
