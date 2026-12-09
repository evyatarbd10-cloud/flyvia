/* שלושה יעדים (TP1/TP2/TP3) — שליש בכל יעד, אחרי TP1 הסטופ עובר לכניסה */
import { fmt } from '../api';
import { useI18n } from '../i18n';
import { cx } from './ui';

export function TpLadder({ tps, base: refPrice, long, proxy, hits, compact, beAt = 1 }: { tps: [number, number, number]; base: number; long: boolean; proxy: boolean; hits?: number | null; compact?: boolean; beAt?: number }) {
  const { t } = useI18n();
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {tps.map((p, i) => {
          const d = fmt(Math.abs(p - refPrice)), hit = hits != null && hits > i;
          return (
            <div key={i} className={cx('rounded-xl p-2.5', hit ? 'bg-bull/25 ring-1 ring-bull/50' : 'bg-bull/10')}>
              <div className="flex items-center justify-between text-[11px] text-ink-400"><span>TP{i + 1}</span>{hit && <span className="text-bull">✓</span>}</div>
              <div className={cx('font-semibold text-bull', proxy ? 'text-sm' : 'num')}>{proxy ? t(long ? 'fc.distAbove' : 'fc.distBelow', { d }) : fmt(p)}</div>
              {!compact && <div className="text-[10px] text-ink-400">{proxy ? <span className="num line-through decoration-ink-600">{fmt(p)}</span> : t(long ? 'fc.distAbove' : 'fc.distBelow', { d })}</div>}
            </div>
          );
        })}
      </div>
      <p className="mt-1 text-[10px] text-ink-400">{t(beAt > 1 ? 'tp3.note2' : 'tp3.note', { n: beAt })}</p>
    </div>
  );
}

/** "TP2 ✓" / "TP1 ✓ → BE" — תיאור קצר של התוצאה */
export function tpHitsLabel(hits: number | null | undefined, t: (k: string, p?: Record<string, string | number>) => string) {
  if (hits == null) return null;
  return hits === 0 ? null : t('tp3.hits', { n: hits });
}
