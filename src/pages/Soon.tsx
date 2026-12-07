import { useI18n } from '../i18n';
import { Card } from '../components/ui';

export function SoonPage({ id }: { id: 'news' | 'chat' | 'backtest' | 'alerts' }) {
  const { t } = useI18n();
  return (
    <Card title={t('nav.' + id)}>
      <div className="mx-auto max-w-xl py-10 text-center">
        <div className="mb-3 text-4xl text-gold-500">✦</div>
        <h2 className="mb-2 text-lg font-bold">{t('soon.title')}</h2>
        <p className="text-sm text-ink-300">{t('soon.text')}</p>
        <p className="mt-4 rounded-lg bg-ink-800 px-4 py-3 text-sm text-ink-200"><b className="text-gold-300">{t('soon.needs')}</b> {t('soon.' + id)}</p>
      </div>
    </Card>
  );
}
