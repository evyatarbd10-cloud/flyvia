/* GOLD AI — שרת: API, WebSocket והגשת האתר */
import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { TFS, HORIZONS, type TF } from '../shared/types';
import { config, servicesStatus } from './config';
import { MarketHub } from './market';
import { Forecaster } from './forecaster';
import { DemoService } from './demo';
import { store } from './store';
import { oandaProvider } from './providers/oanda';
import { binanceProvider } from './providers/binance';
import { simulatedProvider } from './providers/simulated';
import { twelveDataProvider } from './providers/twelvedata';
import { hybridProvider } from './providers/hybrid';
import { TelegramBot } from './telegram';
import { ResearchEngine } from './research/engine';
import { researchRoutes } from './research/api';
import { SmartFilter } from './stf';
import { stfRoutes } from './stfApi';

const provider = config.dataProvider === 'oanda' ? oandaProvider()
  : config.dataProvider === 'simulated' ? simulatedProvider()
  : config.dataProvider === 'twelvedata' && config.twelvedata.key ? twelveDataProvider(config.twelvedata.key, config.twelvedata.pollSec, config.twelvedata.base)
  : config.dataProvider === 'binance' ? binanceProvider()
  : hybridProvider();
const hub = new MarketHub(provider);
const forecaster = new Forecaster(hub);
const demo = new DemoService(hub, forecaster);
const research = new ResearchEngine(hub);
// Smart Trade Filter: שכבת הבקרה שכל איתות (מנוע, עסקת היום, אסטרטגיה) עובר לפני עסקה
const stf = new SmartFilter(hub);
forecaster.stf = stf; research.stf = stf;
stf.trades = () => forecaster.history.filter(f => f.direction !== 'WAIT' && f.sl != null).map(f => ({ f, o: forecaster.outcomes.get(f.id) ?? null }));
stf.path = start => forecaster.pathFrom(start);
const telegram = new TelegramBot(hub, forecaster, research, stf);

const app = express();
app.use(express.json({ limit: '64kb' }));

const CLIENT_RE = /^[a-f0-9-]{16,64}$/i;
const clientOf = (req: express.Request) => {
  const id = String(req.header('x-client-id') || '');
  return CLIENT_RE.test(id) ? id : null;
};
const needClient: express.RequestHandler = (req, res, next) => {
  if (!clientOf(req)) { res.status(400).json({ error: 'missing x-client-id' }); return; }
  next();
};
const tfOf = (v: unknown): TF => (TFS as readonly string[]).includes(String(v)) ? (v as TF) : '15m';
const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>): express.RequestHandler =>
  (req, res) => { fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: String(e?.message || e) }); }); };

app.get('/api/status', (_req, res) => {
  res.json({ market: hub.status(), tick: hub.tick, storage: { kind: store.kind, persistent: store.persistent, error: store.error }, services: servicesStatus(), telegram: telegram.status(), research: tradingMode(), serverTime: Date.now() / 1000 });
});
/** מצב מסחר: NO TRADE כל עוד אין אסטרטגיה שעברה את כל הבדיקות ואושרה ידנית */
function tradingMode() {
  const a = research.active();
  return { mode: a ? 'active' : 'no_trade', active: a ? { id: a.id, version: a.version, key: a.key, tf: a.def.tf } : null, running: research.running };
}
researchRoutes(app, research, forecaster, wrap);
stfRoutes(app, stf, forecaster, wrap);

let lastTest = 0;
app.post('/api/telegram/test', wrap(async (_req, res) => {
  if (!telegram.status().configured) { res.status(422).json({ error: 'tg.notConfigured' }); return; }
  if (Date.now() - lastTest < 60_000) { res.status(429).json({ error: 'tg.wait' }); return; } // האתר ציבורי — מונעים הצפה
  lastTest = Date.now();
  try { await telegram.test(); res.json({ ok: true }); } catch { res.status(422).json({ error: 'tg.noChats' }); }
}));

app.get('/api/candles', (req, res) => { res.json(hub.candles[tfOf(req.query.tf)] || []); });
app.get('/api/analysis', (req, res) => { res.json(hub.analyses[tfOf(req.query.tf)] || null); });
app.get('/api/forecasts', (_req, res) => { res.json(forecaster.current); });
app.get('/api/forecasts/history', (req, res) => {
  const limit = Math.min(500, Number(req.query.limit) || 100);
  const items = forecaster.signals().slice(-limit).reverse();
  res.json({ stats: forecaster.stats(), items });
});

/** איתותים עצמאיים בטווח זמן — הסיכום השבועי מחושב בדפדפן (לפי אזור הזמן של המשתמש) */
app.get('/api/signals', (req, res) => {
  const from = Number(req.query.from) || 0, to = Number(req.query.to) || Date.now() / 1000;
  const all = forecaster.signals();
  res.json({ signals: all.filter(s => s.createdAt >= from && s.createdAt < to), first: all[0]?.createdAt ?? null });
});

app.get('/api/demo', needClient, wrap(async (req, res) => res.json(await demo.summary(clientOf(req)!))));
app.get('/api/demo/journal', needClient, wrap(async (req, res) => res.json(await demo.journal(clientOf(req)!))));
app.post('/api/demo/orders', needClient, wrap(async (req, res) => {
  const b = req.body || {};
  const r = await demo.open(clientOf(req)!, { side: b.side, lots: Number(b.lots), sl: Number(b.sl), tp: b.tp === null || b.tp === '' || b.tp === undefined ? null : Number(b.tp), reason: b.reason, horizon: HORIZONS.includes(b.horizon) ? b.horizon : null });
  res.status(r.ok ? 200 : 422).json(r);
}));
app.post('/api/demo/positions/:id/close', needClient, wrap(async (req, res) => {
  const r = await demo.close(clientOf(req)!, String(req.params.id));
  res.status(r.ok ? 200 : 422).json(r);
}));
app.put('/api/demo/settings', needClient, wrap(async (req, res) => res.json(await demo.updateSettings(clientOf(req)!, req.body || {}))));
app.post('/api/demo/reset', needClient, wrap(async (req, res) => { await demo.reset(clientOf(req)!); res.json({ ok: true }); }));

// אתר (build של Vite)
const here = dirname(fileURLToPath(import.meta.url));
const dist = [resolve('dist'), join(here, '..', 'dist')].find(d => existsSync(join(d, 'index.html'))) || resolve('dist');
if (existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^(?!\/api|\/ws).*/, (_req, res) => res.sendFile(join(dist, 'index.html')));
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const clients = new Map<WebSocket, string | null>();
const send = (ws: WebSocket, msg: unknown) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); };
const broadcast = (msg: unknown) => { const s = JSON.stringify(msg); for (const ws of clients.keys()) if (ws.readyState === WebSocket.OPEN) ws.send(s); };

wss.on('connection', ws => {
  clients.set(ws, null);
  send(ws, { type: 'status', market: hub.status() });
  if (hub.tick) send(ws, { type: 'tick', tick: hub.tick });
  ws.on('message', raw => {
    try { const m = JSON.parse(String(raw)); if (m.type === 'hello' && CLIENT_RE.test(m.clientId)) clients.set(ws, m.clientId); } catch { /* התעלמות */ }
  });
  ws.on('close', () => clients.delete(ws));
});

let lastTickSent = 0;
hub.on('tick', t => { const now = Date.now(); if (now - lastTickSent >= 250) { lastTickSent = now; broadcast({ type: 'tick', tick: t }); } });
hub.on('candle', (tf, candle) => broadcast({ type: 'candle', tf, candle }));
hub.on('analysis', tf => broadcast({ type: 'analysis', tf }));
hub.on('status', s => broadcast({ type: 'status', market: s }));
forecaster.on('forecasts', () => broadcast({ type: 'forecasts' }));
forecaster.on('outcome', () => broadcast({ type: 'outcome' }));
research.on('changed', () => broadcast({ type: 'research' }));
stf.on('changed', () => broadcast({ type: 'stf' }));
demo.on('changed', (clientId: string) => { for (const [ws, id] of clients) if (id === clientId) send(ws, { type: 'demo' }); });
// עדכון רווח צף בחשבונות דמו עם פוזיציות פתוחות
setInterval(() => { for (const [ws, id] of clients) if (id) send(ws, { type: 'demo-tick' }); }, 3000);

async function main() {
  console.log(`GOLD AI · provider=${provider.name} (${provider.instrument}) · storage=${store.kind}`);
  server.listen(config.port, () => console.log(`listening on :${config.port}`));
  await stf.init();
  await hub.start();
  await forecaster.init();
  await demo.init();
  await research.init();
  await telegram.start();
  console.log('market hub ready', hub.status());
}
main().catch(e => { console.error('fatal', e); process.exit(1); });
