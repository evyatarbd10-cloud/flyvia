import { useEffect, useState } from 'react';
import type { Forecast } from '../shared/types';
import { Layout, type Page } from './components/Layout';
import { Dashboard } from './pages/Dashboard';
import { AnalysisPage } from './pages/Analysis';
import { ForecastsPage } from './pages/Forecasts';
import { DemoPage } from './pages/Demo';
import { JournalPage } from './pages/Journal';
import { RiskPage } from './pages/Risk';
import { SystemPage } from './pages/System';
import { SoonPage } from './pages/Soon';
import { WeeklyPage } from './pages/Weekly';
import { LabPage } from './pages/Lab';
import { LearningPage } from './pages/Learning';
import { FilterPage } from './pages/Filter';
import { AutoDemoPage } from './pages/AutoDemo';

const PAGES: Page[] = ['dashboard', 'analysis', 'forecasts', 'demo', 'autodemo', 'journal', 'weekly', 'filter', 'lab', 'learning', 'risk', 'news', 'chat', 'alerts', 'system'];
const fromHash = (): Page => { const h = location.hash.replace('#', ''); return h === 'backtest' ? 'lab' : PAGES.includes(h as Page) ? h as Page : 'dashboard'; };

export default function App() {
  const [page, setPageState] = useState<Page>(fromHash);
  const [preset, setPreset] = useState<Forecast | null>(null);
  useEffect(() => { const on = () => setPageState(fromHash()); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const setPage = (p: Page) => { location.hash = p; setPageState(p); scrollTo({ top: 0 }); };
  return (
    <Layout page={page} setPage={setPage}>
      {page === 'dashboard' && <Dashboard go={setPage} />}
      {page === 'analysis' && <AnalysisPage />}
      {page === 'forecasts' && <ForecastsPage onTrade={f => { setPreset(f); setPage('demo'); }} />}
      {page === 'demo' && <DemoPage preset={preset} clearPreset={() => setPreset(null)} />}
      {page === 'journal' && <JournalPage />}
      {page === 'weekly' && <WeeklyPage />}
      {page === 'filter' && <FilterPage />}
      {page === 'autodemo' && <AutoDemoPage />}
      {page === 'lab' && <LabPage />}
      {page === 'learning' && <LearningPage go={setPage} />}
      {page === 'risk' && <RiskPage />}
      {page === 'system' && <SystemPage />}
      {(page === 'news' || page === 'chat' || page === 'alerts') && <SoonPage id={page} />}
    </Layout>
  );
}
