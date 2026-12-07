/* GoldPulse — נתוני מחיר בזמן אמת.
   מקור: PAXG (Pax Gold) — מטבע מגובה בזהב פיזי (אונקיה אחת לכל מטבע), שעוקב צמוד אחרי XAU/USD ונסחר 24/7.
   מקור ראשי: Binance (WebSocket בזמן אמת). גיבוי: Coinbase (עדכון כל 10 שניות). */

const TIMEFRAMES = {
  '1m': { label: 'דקה', sec: 60 },
  '5m': { label: '5 דק׳', sec: 300 },
  '15m': { label: '15 דק׳', sec: 900 },
  '1h': { label: 'שעה', sec: 3600 },
};

const BINANCE_REST = 'https://data-api.binance.vision/api/v3/klines';
const BINANCE_WS = 'wss://data-stream.binance.vision/ws/paxgusdt@kline_';
const COINBASE_REST = 'https://api.exchange.coinbase.com/products/PAXG-USD/candles';

async function fetchJSON(url, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function binanceHistory(tf) {
  const rows = await fetchJSON(`${BINANCE_REST}?symbol=PAXGUSDT&interval=${tf}&limit=1000`);
  return rows.map(r => ({ time: r[0] / 1000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
}

async function coinbaseHistory(tf) {
  const g = TIMEFRAMES[tf].sec;
  const rows = await fetchJSON(`${COINBASE_REST}?granularity=${g}`);
  return rows.map(r => ({ time: r[0], low: +r[1], high: +r[2], open: +r[3], close: +r[4], volume: +r[5] }))
    .sort((a, b) => a.time - b.time);
}

/* מחבר לזרם נתונים. onHistory(candles) — טעינה מלאה; onBar(bar, closed) — עדכון נר; onStatus(text, ok) */
function createFeed({ onHistory, onBar, onStatus }) {
  let tf = '5m', ws = null, poll = null, source = null, stopped = false, retry = 0, gen = 0;

  function cleanup() {
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    if (poll) { clearInterval(poll); poll = null; }
  }

  async function start(newTf) {
    tf = newTf || tf;
    const my = ++gen;
    cleanup();
    stopped = false;
    onStatus('מתחבר…', null);
    try {
      const c = await binanceHistory(tf);
      if (my !== gen) return;
      source = 'Binance';
      onHistory(c, source);
      openSocket(my);
    } catch (e) {
      try {
        const c = await coinbaseHistory(tf);
        if (my !== gen) return;
        source = 'Coinbase';
        onHistory(c, source);
        startPolling(my, c[c.length - 1]?.time);
      } catch (e2) {
        if (my !== gen) return;
        onStatus('אין חיבור לנתונים — מנסה שוב…', false);
        setTimeout(() => my === gen && start(), Math.min(30000, 3000 * ++retry));
      }
    }
  }

  function openSocket(my) {
    ws = new WebSocket(BINANCE_WS + tf);
    ws.onopen = () => { retry = 0; onStatus('חי · Binance', true); };
    ws.onmessage = ev => {
      const k = JSON.parse(ev.data).k;
      if (!k) return;
      onBar({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v }, k.x);
    };
    ws.onclose = () => {
      if (stopped || my !== gen) return;
      onStatus('החיבור נותק — מתחבר מחדש…', false);
      setTimeout(() => my === gen && start(), Math.min(20000, 2000 * ++retry)); // טעינה מחדש ממלאת חורים
    };
  }

  function startPolling(my, lastTime) {
    onStatus('חי · Coinbase (כל 10 שנ׳)', true);
    let last = lastTime;
    poll = setInterval(async () => {
      if (my !== gen) return;
      try {
        const c = await coinbaseHistory(tf);
        for (const bar of c.filter(b => b.time >= last)) {
          const closed = bar.time + TIMEFRAMES[tf].sec <= Date.now() / 1000;
          onBar(bar, closed);
        }
        last = c[c.length - 1].time;
        onStatus('חי · Coinbase (כל 10 שנ׳)', true);
      } catch { onStatus('Coinbase לא מגיב — מנסה שוב…', false); }
    }, 10000);
  }

  return {
    start,
    stop() { stopped = true; gen++; cleanup(); },
    get tf() { return tf; },
    get source() { return source; },
  };
}
