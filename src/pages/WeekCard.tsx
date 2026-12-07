/* כרטיס בלוח הבקרה: תמצית השבוע; בסוף השבוע (שישי בערב ושבת) מודגש כ"הסיכום מוכן" */
import { useMemo } from 'react';
import { report } from '../../shared/report';
import { fmt } from '../api';
import { useI18n } from '../i18n';
import { cx } from '../components/ui';
import { useWeekSignals, weekStart } from './Weekly';

export function WeekCard({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  const from = useMemo(() => weekStart(Date.now() / 1000), []);
  const { data } = useWeekSignals(from, from + 7 * 86400 + 3600);
  const r = useMemo(() => data ? report(data.signals, from, from + 7 * 86400 + 3600) : null, [data, from]);
  const now = new Date();
  const weekend = (now.getDay() === 5 && now.getHours() >= 18) || now.getDay() === 6;
  return (
    <button type="button" onClick={onOpen} className={cx('w-full rounded-2xl border p-4 text-start transition hover:brightness-110',
      weekend ? 'border-gold-500/60 bg-gradient-to-br from-gold-500/15 to-ink-900' : 'border-ink-700/80 bg-ink-900/80')}>
      <div className="flex items-center justify-between">
        <span className={cx('text-sm font-bold', weekend ? 'text-gold-300' : 'text-ink-100')}>{weekend ? '★ ' + t('wk.cardReady') : t('wk.cardTitle')}</span>
        <span className="text-xs text-gold-400">{t('wk.cardOpen')} {document.dir === 'rtl' ? '←' : '→'}</span>
      </div>
      {r && (
        <div className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="font-sans text-ink-300">{t('wk.signals')}: <b className="num text-ink-100">{r.total.n}</b></span>
          <span className="text-bull">✓ {r.total.wins}</span><span className="text-bear">✗ {r.total.losses}</span><span className="text-ink-400">⌛ {r.total.expired}</span>
          {r.total.n - r.open > 0 && <b className={r.total.r > 0 ? 'text-bull' : r.total.r < 0 ? 'text-bear' : ''}>{r.total.r > 0 ? '+' : ''}{fmt(r.total.r)}R</b>}
        </div>
      )}
    </button>
  );
}
