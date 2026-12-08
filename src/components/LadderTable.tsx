/* פילוח לפי יעדים: סטופ / TP1 בלבד / עד TP2 / עד TP3 — עם פס מוערם לכל שורה */
import type { ReactNode } from 'react';
import type { Ladder } from '../../shared/report';
import { fmt } from '../api';
import { useI18n } from '../i18n';
import { cx } from './ui';

const SEGS = [
  { k: 'sl', cls: 'bg-bear', txt: 'text-bear' },
  { k: 'trail', cls: 'bg-bull/25', txt: 'text-bull/70' },
  { k: 'tp1', cls: 'bg-bull/40', txt: 'text-bull/80' },
  { k: 'tp2', cls: 'bg-bull/70', txt: 'text-bull' },
  { k: 'tp3', cls: 'bg-bull', txt: 'text-bull' },
] as const;

export function LadderTable({ rows }: { rows: { label: ReactNode; ladder: Ladder; hl?: boolean }[] }) {
  const { t } = useI18n();
  const shown = rows.filter(r => r.ladder.n > 0);
  if (!shown.length) return <p className="py-4 text-center text-sm text-ink-400">{t('ld.none')}</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-xs text-ink-400"><tr className="border-b border-ink-700">
            <th className="py-2 text-start">⏱</th><th className="text-end">{t('ld.n')}</th>
            {SEGS.map(s => <th key={s.k} className={cx('text-end', s.txt)}>{t('ld.' + s.k)}</th>)}
            <th className="text-end">{t('ld.avgR')}</th><th className="w-36" />
          </tr></thead>
          <tbody className="num">
            {shown.map((r, i) => {
              const L = r.ladder, avg = L.r / L.n;
              return (
                <tr key={i} className={cx('border-b border-ink-800', r.hl && 'bg-gold-500/5')}>
                  <td className="py-2 font-sans">{r.label}</td><td className="text-end">{L.n}</td>
                  {SEGS.map(s => <td key={s.k} className="text-end">{L[s.k]} <span className="text-[10px] text-ink-500">({Math.round(L[s.k] / L.n * 100)}%)</span></td>)}
                  <td className={cx('text-end', avg > 0 ? 'text-bull' : avg < 0 ? 'text-bear' : '')}>{avg > 0 ? '+' : ''}{fmt(avg)}</td>
                  <td className="ps-3"><div className="flex h-2 w-32 overflow-hidden rounded-full bg-ink-800" style={{ direction: 'ltr' }}>{SEGS.map(s => <i key={s.k} className={s.cls} style={{ width: `${L[s.k] / L.n * 100}%` }} />)}</div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-ink-400">{t('ld.note')}</p>
    </div>
  );
}
