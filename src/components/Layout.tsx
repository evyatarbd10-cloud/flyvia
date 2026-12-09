/* מבנה הדף: תפריט צדדי, פס עליון עם מחיר חי והודעות מצב */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { fmt, useStatus, useTick } from '../api';
import { cx } from './ui';

export type Page = 'dashboard' | 'analysis' | 'forecasts' | 'demo' | 'autodemo' | 'journal' | 'weekly' | 'filter' | 'lab' | 'learning' | 'risk' | 'news' | 'chat' | 'alerts' | 'system';
const NAV: { id: Page; icon: string; soon?: boolean }[] = [
  { id: 'dashboard', icon: '◧' }, { id: 'analysis', icon: '⌁' }, { id: 'forecasts', icon: '◎' }, { id: 'demo', icon: '◈' }, { id: 'autodemo', icon: '⟳' }, { id: 'journal', icon: '☰' }, { id: 'weekly', icon: '▤' }, { id: 'filter', icon: '⛉' }, { id: 'lab', icon: '⚗' }, { id: 'learning', icon: '✺' }, { id: 'risk', icon: '⚖' },
  { id: 'news', icon: '✦', soon: true }, { id: 'chat', icon: '✧', soon: true }, { id: 'alerts', icon: '◔', soon: true },
  { id: 'system', icon: '⚙' },
];

export function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden="true">
        <defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f3dc96" /><stop offset=".6" stopColor="#d4af37" /><stop offset="1" stopColor="#7d6419" /></linearGradient></defs>
        <rect x="1" y="1" width="38" height="38" rx="10" fill="#0b0d10" stroke="url(#lg)" strokeWidth="1.5" />
        <path d="M9 28 L31 28 L27 20 L13 20 Z" fill="url(#lg)" />
        <polyline points="8,14 15,14 18,8 22,18 25,12 32,12" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="leading-tight">
        <div className="text-[17px] font-extrabold tracking-[0.12em] text-gold-400">GOLD<span className="text-ink-100"> AI</span></div>
        <div className="text-[10px] text-ink-400">XAU/USD</div>
      </div>
    </div>
  );
}

function LivePrice() {
  const tick = useTick();
  const prev = useRef<number | null>(null);
  const [flash, setFlash] = useState('');
  useEffect(() => {
    if (!tick) return;
    if (prev.current !== null && tick.mid !== prev.current) setFlash(tick.mid > prev.current ? 'animate-flashUp' : 'animate-flashDown');
    prev.current = tick.mid;
    const id = setTimeout(() => setFlash(''), 900);
    return () => clearTimeout(id);
  }, [tick]);
  return <span key={tick?.mid} className={cx('num text-lg font-bold text-ink-100', flash)}>{tick ? fmt(tick.mid) : '—'}</span>;
}

export function Layout({ page, setPage, children }: { page: Page; setPage: (p: Page) => void; children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  const { status, market, socket } = useStatus();
  const [open, setOpen] = useState(false);
  const conn = !socket ? 'server' : !market ? 'down' : !market.connected ? 'down' : !market.marketOpen ? 'closed' : 'live';
  const connTone = conn === 'live' ? 'bg-bull' : conn === 'closed' ? 'bg-gold-500' : 'bg-bear';

  const nav = (
    <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-2">
      {NAV.map(n => (
        <button key={n.id} type="button" disabled={false} onClick={() => { setPage(n.id); setOpen(false); }}
          className={cx('group flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-start text-sm transition',
            page === n.id ? 'bg-gold-500/10 text-gold-300 ring-1 ring-gold-600/40' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100',
            n.soon && page !== n.id && 'opacity-60')}>
          <span className="w-5 text-center text-base text-gold-500/80">{n.icon}</span>
          <span className="flex-1">{t('nav.' + n.id)}</span>
          {n.soon && <span className="rounded bg-ink-700 px-1.5 py-0.5 text-[9px] text-ink-300">{t('nav.soon')}</span>}
        </button>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-ink-950 text-ink-100">
      {/* תפריט צדדי */}
      <aside className={cx('fixed inset-y-0 start-0 z-40 flex w-64 flex-col border-e border-ink-700/70 bg-ink-900/95 backdrop-blur transition-transform lg:translate-x-0',
        open ? 'translate-x-0' : 'max-lg:ltr:-translate-x-full max-lg:rtl:translate-x-full')}>
        <div className="flex items-center justify-between px-5 py-5"><Logo /></div>
        {nav}
        <div className="space-y-3 border-t border-ink-700/70 p-4">
          <div className="flex items-center gap-2 text-xs text-ink-300">
            <span className={cx('h-2 w-2 rounded-full', connTone, conn === 'live' && 'animate-pulse')} />
            {t('conn.' + conn)}
            {market && <span className="ms-auto text-[10px] text-ink-400">{market.provider}</span>}
          </div>
          <button type="button" onClick={() => setLang(lang === 'he' ? 'en' : 'he')} className="w-full rounded-lg border border-ink-600 py-2 text-xs font-semibold text-ink-200 hover:border-gold-600 hover:text-gold-300">
            🌐 {t('nav.lang')}
          </button>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/60 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="lg:ps-64">
        {/* פס עליון */}
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-ink-700/70 bg-ink-950/90 px-4 py-2.5 backdrop-blur">
          <button type="button" className="rounded-lg border border-ink-600 px-2.5 py-1.5 text-lg lg:hidden" onClick={() => setOpen(true)} aria-label="menu">☰</button>
          <div className="lg:hidden"><Logo /></div>
          <div className="ms-auto flex items-center gap-3">
            <span className="hidden text-xs text-ink-400 sm:inline">{market?.instrument ?? 'XAU/USD'}</span>
            <LivePrice />
            <span className={cx('h-2 w-2 rounded-full', connTone)} title={t('conn.' + conn)} />
          </div>
        </header>

        {/* הודעות מצב — לא מסתירים שום בעיה בנתונים */}
        <div className="space-y-2 px-4 pt-3 empty:hidden">
          {!socket && <Banner tone="red">{t('banner.server')}</Banner>}
          {market?.simulated && <Banner tone="red">⚠ {t('banner.simulated')}</Banner>}
          {socket && market && !market.connected && <Banner tone="red">⛔ {t('banner.down')}{market.error ? ` (${market.error})` : ''}</Banner>}
          {market?.connected && !market.marketOpen && <Banner tone="gold">{t('banner.closed')}</Banner>}
          {market?.isProxy && <Banner tone="gold">{t('banner.proxy')}{market.note ? <span className="block text-[11px] opacity-70">{market.note}</span> : null}</Banner>}
          {market?.provider === 'hybrid' && !market.isProxy && market.basis != null && <Banner tone="muted">ⓘ {t('banner.hybrid', { b: (market.basis >= 0 ? '+' : '') + market.basis.toFixed(2) })}</Banner>}
          {market?.pollSec && market.pollSec > 15 && <Banner tone="muted">⏱ {t('banner.polling', { n: market.pollSec })}</Banner>}
          {status && !status.storage.persistent && <Banner tone="muted">{t('banner.storage')}</Banner>}
          {status?.storage.error && <Banner tone="red">⚠ {t('banner.storageError')} ({status.storage.error})</Banner>}
        </div>

        <main className="mx-auto max-w-[1500px] p-4">{children}</main>
        <footer className="px-4 pb-6 text-center text-[11px] text-ink-400">{t('common.disclaimer')}</footer>
      </div>
    </div>
  );
}

function Banner({ tone, children }: { tone: 'red' | 'gold' | 'muted'; children: ReactNode }) {
  const c = tone === 'red' ? 'border-bear/40 bg-bear/10 text-red-200' : tone === 'gold' ? 'border-gold-600/40 bg-gold-500/10 text-gold-300' : 'border-ink-600 bg-ink-800/70 text-ink-300';
  return <div className={cx('rounded-xl border px-4 py-2.5 text-xs leading-relaxed', c)}>{children}</div>;
}
