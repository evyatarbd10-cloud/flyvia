/* GoldPulse — ממשק ולוגיקת התראות */
{
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt = (v, d = 2) => v == null || !isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const usd = v => `<span class="num">$${fmt(v)}</span>`;
  const timeStr = t => new Date(t * 1000).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  const dateTimeStr = t => new Date(t * 1000).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  const TZ = -new Date().getTimezoneOffset() * 60; // הגרף מציג שעון מקומי
  const dirWord = d => d === 1 ? 'קנייה' : d === -1 ? 'מכירה' : 'אין איתות';
  const dirCls = d => d === 1 ? 'buy' : d === -1 ? 'sell' : 'none';

  /* ───── הגדרות שנשמרות במכשיר ───── */
  const store = {
    get(k, def) { try { const v = localStorage.getItem('gp.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
    set(k, v) { try { localStorage.setItem('gp.' + k, JSON.stringify(v)); } catch { /* מצב פרטי */ } },
  };
  const S = {
    tf: store.get('tf', '5m'),
    enabled: store.get('enabled', STRATEGIES.map(s => s.id)),
    chartStrategy: store.get('chartStrategy', 'auto'),
    alerts: store.get('alerts', { signals: true, consensus: true, sound: true, vibrate: true }),
    priceAlerts: store.get('priceAlerts', []),
    log: store.get('log', []),
    view: 'forecast',
  };
  let candles = [], analysis = null, lastClosedTime = null, lastLabel = null, seen = new Set(), unread = 0, prevPrice = null;

  /* ───── גרף ───── */
  let chart, candleSeries, ema9S, ema21S, vwapS;
  const priceLines = [];
  function initChart() {
    if (typeof LightweightCharts === 'undefined') { $('chart').innerHTML = '<div class="msg">הגרף לא נטען</div>'; return; }
    chart = LightweightCharts.createChart($('chart'), {
      autoSize: true,
      layout: { background: { type: 'solid', color: '#161b22' }, textColor: '#8b949e', fontFamily: 'Heebo, system-ui, sans-serif' },
      grid: { vertLines: { color: '#1f2630' }, horzLines: { color: '#1f2630' } },
      rightPriceScale: { borderColor: '#2a323d' },
      timeScale: { borderColor: '#2a323d', timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
    });
    candleSeries = chart.addCandlestickSeries({ upColor: '#26a69a', downColor: '#ef5350', borderVisible: false, wickUpColor: '#26a69a', wickDownColor: '#ef5350' });
    const line = color => chart.addLineSeries({ color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    ema9S = line('#e6c35c'); ema21S = line('#58a6ff'); vwapS = line('#bc8cff');
  }
  const toBar = k => ({ time: k.time + TZ, open: k.open, high: k.high, low: k.low, close: k.close });
  const toLine = (arr, offset = 0) => arr.map((v, i) => v == null ? null : { time: candles[i + offset].time + TZ, value: v }).filter(Boolean);

  function drawChart() {
    if (!chart || !analysis) return;
    const closed = closedCandles();
    candleSeries.setData(candles.map(toBar));
    ema9S.setData(toLine(analysis.I.ema9));
    ema21S.setData(toLine(analysis.I.ema21));
    vwapS.setData(toLine(analysis.I.vwap));
    // סימוני איתותים
    const pick = chartStrategyResult();
    const markers = [];
    if (pick) pick.signals.forEach((d, i) => {
      if (!d) return;
      markers.push({ time: closed[i].time + TZ, position: d === 1 ? 'belowBar' : 'aboveBar', color: d === 1 ? '#26a69a' : '#ef5350', shape: d === 1 ? 'arrowUp' : 'arrowDown' });
    });
    candleSeries.setMarkers(markers);
    drawPriceLines();
  }

  function drawPriceLines() {
    if (!candleSeries) return;
    while (priceLines.length) candleSeries.removePriceLine(priceLines.pop());
    for (const p of S.priceAlerts) priceLines.push(candleSeries.createPriceLine({ price: p.price, color: '#e6c35c', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '🔔' }));
  }

  function chartStrategyResult() {
    if (!analysis) return null;
    const usable = analysis.results.filter(r => !r.unavailable);
    if (S.chartStrategy !== 'auto') return usable.find(r => r.strategy.id === S.chartStrategy) || null;
    return [...usable].filter(r => r.bt.count >= 5).sort((a, b) => b.bt.net - a.bt.net)[0] || usable[0];
  }

  /* ───── נתונים ───── */
  const closedCandles = () => {
    const last = candles[candles.length - 1];
    return last && !last.closed ? candles.slice(0, -1) : candles;
  };

  function recompute() {
    const closed = closedCandles();
    if (closed.length < 60) return;
    analysis = analyze(closed, S.enabled);
    lastClosedTime = closed[closed.length - 1].time;
  }

  const feed = createFeed({
    onHistory(c, source) {
      const now = Date.now() / 1000, sec = TIMEFRAMES[S.tf].sec;
      c.forEach(k => { k.closed = k.time + sec <= now; });
      candles = c;
      $('srcName').textContent = `${source} · PAXG/USD`;
      recompute();
      // לא מתריעים על איתותים היסטוריים
      if (analysis) {
        analysis.results.forEach(r => r.lastIdx >= 0 && seen.add(`${r.strategy.id}-${r.time}`));
        lastLabel = scoreLabel(analysis.score).cls.split(' ')[0];
      }
      renderAll();
      if (chart) chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 150), to: candles.length + 3 });
    },
    onBar(bar, closed) {
      bar.closed = closed;
      const last = candles[candles.length - 1];
      if (last && bar.time === last.time) candles[candles.length - 1] = bar;
      else if (!last || bar.time > last.time) { candles.push(bar); if (candles.length > 1500) candles.shift(); }
      if (candleSeries) candleSeries.update(toBar(bar));
      renderQuote();
      checkPriceAlerts(bar.close);
      if (closed && bar.time !== lastClosedTime) {
        recompute();
        checkSignalAlerts();
        renderAll();
      }
    },
    onStatus(text, ok) {
      $('status').querySelector('span').textContent = text;
      $('status').querySelector('.dot').className = 'dot' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
    },
  });

  /* ───── תצוגה ───── */
  function renderAll() {
    renderQuote(); renderForecast(); renderLevels(); renderPlan(); renderRecent(); renderMethods(); drawChart();
  }

  function renderQuote() {
    const last = candles[candles.length - 1];
    if (!last) return;
    const el = $('price');
    el.textContent = '$' + fmt(last.close);
    if (prevPrice !== null && last.close !== prevPrice) {
      el.className = 'price ' + (last.close > prevPrice ? 'up' : 'down');
      clearTimeout(renderQuote.t); renderQuote.t = setTimeout(() => el.className = 'price', 800);
    }
    prevPrice = last.close;
    const dayAgo = last.time - 86400;
    const ref = candles.find(k => k.time >= dayAgo) || candles[0];
    const ch = last.close - ref.open, pct = ch / ref.open * 100;
    const span = last.time - ref.time >= 86000 ? '24 ש׳' : 'בגרף';
    $('change').className = 'change ' + (ch >= 0 ? 'up' : 'down');
    $('change').textContent = `${ch >= 0 ? '+' : ''}${fmt(ch)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${span}`;
    document.title = `$${fmt(last.close)} · GoldPulse`;
  }

  function renderForecast() {
    if (!analysis) return;
    const { score, results } = analysis;
    const lab = scoreLabel(score);
    $('needle').style.transform = `rotate(${Math.max(-1, Math.min(1, score)) * 80}deg)`;
    const h = $('verdict'); h.textContent = lab.text; h.className = lab.cls;
    const act = results.filter(r => r.enabled && !r.unavailable);
    const b = act.filter(r => r.active === 1).length, s = act.filter(r => r.active === -1).length;
    $('verdictSub').textContent = `שקלול של ${act.length} שיטות על נרות של ${TIMEFRAMES[S.tf].label} · עודכן ${timeStr(lastClosedTime + TIMEFRAMES[S.tf].sec)}`;
    $('votes').innerHTML = `<span class="b">▲ ${b} בקנייה</span><span class="s">▼ ${s} במכירה</span><span>● ${act.length - b - s} ללא איתות</span>`;
  }

  function renderLevels() {
    if (!analysis) return;
    const i = analysis.I, n = i.closes.length - 1, pv = i.pivots[n];
    const rows = [];
    if (pv) rows.push(['התנגדות 2 (R2)', pv.r2, 'r'], ['התנגדות 1 (R1)', pv.r1, 'r'], ['פיבוט יומי', pv.p, ''], ['תמיכה 1 (S1)', pv.s1, 's'], ['תמיכה 2 (S2)', pv.s2, 's']);
    rows.push(['VWAP היום', i.vwap[n], ''], ['תנודתיות לנר (ATR)', i.atr[n], ''], ['RSI', i.rsi[n], '']);
    $('levels').innerHTML = rows.map(([l, v, c]) => `<tr><td>${l}</td><td class="${c}">${l === 'RSI' ? `<span class="num">${fmt(v, 1)}</span>` : usd(v)}</td></tr>`).join('');
  }

  function renderPlan() {
    if (!analysis) return;
    const i = analysis.I, n = i.closes.length - 1;
    const dir = analysis.score >= 0.12 ? 1 : analysis.score <= -0.12 ? -1 : 0;
    if (!dir || i.atr[n] == null) {
      $('plan').innerHTML = '<p class="muted">אין כרגע כיוון ברור — השיטות חלוקות. במצב כזה סוחרים יומיים רבים פשוט מחכים.</p>';
      return;
    }
    const e = i.closes[n], a = i.atr[n];
    const sl = e - dir * 1.5 * a, tp = e + dir * 2 * a;
    $('plan').innerHTML = `
      <div class="plan-dir ${dirCls(dir)}">${dir === 1 ? '▲ קנייה (לונג)' : '▼ מכירה (שורט)'}</div>
      <div class="plan-box">
        <div><small>כניסה</small><b>${usd(e)}</b></div>
        <div><small>סטופ לוס</small><b class="neg">${usd(sl)}</b></div>
        <div><small>יעד רווח</small><b class="pos">${usd(tp)}</b></div>
      </div>
      <p class="muted">סטופ 1.5×ATR, יעד 2×ATR (יחס סיכון/סיכוי 1:1.33). דוגמה לימודית — לא המלצה.</p>`;
  }

  function renderRecent() {
    if (!analysis) return;
    const items = analysis.results.filter(r => r.lastIdx >= 0 && !r.unavailable)
      .sort((a, b) => b.time - a.time).slice(0, 6);
    $('recent').innerHTML = items.length ? items.map(r => `
      <li><span class="ico ${dirCls(r.dir)}">${r.dir === 1 ? '▲' : '▼'}</span>
        <span class="txt">${esc(r.strategy.name)} — ${dirWord(r.dir)}<small>${dateTimeStr(r.time)} · לפני ${r.ago} נרות · ${usd(r.plan?.entry)}</small></span></li>`).join('')
      : '<li class="empty">אין איתותים</li>';
  }

  function renderMethods() {
    if (!analysis) return;
    const sort = $('methodSort').value;
    const list = [...analysis.results].sort({
      pf: (a, b) => b.bt.net - a.bt.net,
      recent: (a, b) => a.ago - b.ago,
      win: (a, b) => b.bt.winRate - a.bt.winRate,
      name: (a, b) => a.strategy.name.localeCompare(b.strategy.name, 'he'),
    }[sort]);
    $('methods').innerHTML = list.map(r => {
      const s = r.strategy, bt = r.bt;
      const now = r.unavailable ? '<span class="badge none">רק בגרף של עד 15 דק׳</span>'
        : r.active ? `<span class="badge ${dirCls(r.active)}">${r.active === 1 ? '▲' : '▼'} ${dirWord(r.active)}</span><small class="muted">לפני ${r.ago} נרות</small>`
        : `<span class="badge none">אין איתות פעיל</span>${r.lastIdx >= 0 ? `<small class="muted">אחרון: ${dirWord(r.dir)}, ${dateTimeStr(r.time)}</small>` : ''}`;
      return `<article class="method ${r.enabled ? '' : 'off'}">
        <div class="head">
          <div><h3>${esc(s.name)}</h3><span class="fam">${esc(s.family)}</span></div>
          <label class="sw" title="הפעלה"><input type="checkbox" data-toggle="${s.id}" ${r.enabled ? 'checked' : ''}><span></span></label>
        </div>
        <div class="now">${now}</div>
        <p class="how">${esc(s.how)}</p>
        <div class="stats">
          <div><b>${bt.count}</b><small>עסקאות</small></div>
          <div><b>${bt.count ? Math.round(bt.winRate * 100) + '%' : '—'}</b><small>הצלחה</small></div>
          <div><b>${bt.count ? (isFinite(bt.pf) ? bt.pf.toFixed(2) : '∞') : '—'}</b><small>מקדם רווח</small></div>
          <div><b class="${bt.net >= 0 ? 'pos' : 'neg'} num">${bt.count ? (bt.net >= 0 ? '+' : '') + fmt(bt.net) : '—'}</b><small>$ לאונקיה</small></div>
        </div>
      </article>`;
    }).join('');
  }

  /* ───── התראות ───── */
  let audioCtx = null;
  function unlockAudio() {
    if (audioCtx) return;
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* אין תמיכה */ }
  }
  function beep(dir) {
    if (!S.alerts.sound || !audioCtx) return;
    const tones = dir === -1 ? [880, 660] : dir === 1 ? [660, 880] : [740, 740];
    tones.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = f; o.type = 'sine';
      const t = audioCtx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.17);
    });
  }

  async function notify(title, body, dir = 0) {
    const entry = { t: Math.floor(Date.now() / 1000), title, body, dir };
    S.log.unshift(entry); S.log = S.log.slice(0, 60); store.set('log', S.log);
    renderLog();
    toast(`${title} — ${body}`);
    beep(dir);
    if (S.alerts.vibrate && navigator.vibrate) navigator.vibrate(dir ? [200, 100, 200] : 150);
    if (S.view !== 'alerts') { unread++; renderBadge(); }
    if ('Notification' in window && Notification.permission === 'granted') {
      const opts = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: title + body, lang: 'he', dir: 'rtl' };
      try {
        const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
        if (reg) await reg.showNotification(title, opts); else new Notification(title, opts);
      } catch { /* הדפדפן חסם */ }
    }
  }

  function checkSignalAlerts() {
    if (!analysis) return;
    const n = analysis.I.closes.length - 1;
    if (S.alerts.signals) {
      const fresh = analysis.results.filter(r => r.enabled && !r.unavailable && r.lastIdx === n && !seen.has(`${r.strategy.id}-${r.time}`));
      fresh.forEach(r => seen.add(`${r.strategy.id}-${r.time}`));
      // כמה שיטות באותו נר ובאותו כיוון = התראה אחת מרוכזת
      for (const dir of [1, -1]) {
        const g = fresh.filter(r => r.dir === dir);
        if (!g.length) continue;
        const p = g[0].plan;
        const who = g.length === 1 ? g[0].strategy.name : `${g.length} שיטות: ${g.map(r => r.strategy.name).join(', ')}`;
        notify(`${dir === 1 ? '▲ קנייה' : '▼ מכירה'} בזהב · $${fmt(p.entry)}`, `${who} (${TIMEFRAMES[S.tf].label}) · סטופ $${fmt(p.sl)} · יעד $${fmt(p.tp)}`, dir);
      }
    }
    const lab = scoreLabel(analysis.score), cls = lab.cls.split(' ')[0];
    if (S.alerts.consensus && lastLabel !== null && cls !== lastLabel) {
      notify(`התחזית השתנתה: ${lab.text}`, `${Math.round(Math.abs(analysis.score) * 100)}% הסכמה בין השיטות · $${fmt(analysis.I.closes[n])}`, cls === 'buy' ? 1 : cls === 'sell' ? -1 : 0);
    }
    lastLabel = cls;
  }

  function checkPriceAlerts(price) {
    let changed = false;
    S.priceAlerts = S.priceAlerts.filter(p => {
      const hit = p.above ? price >= p.price : price <= p.price;
      if (hit) { notify(`🔔 הזהב הגיע ל-$${fmt(p.price)}`, `מחיר נוכחי $${fmt(price)} (${p.above ? 'עלה מעל' : 'ירד מתחת'} לרמה)`, p.above ? 1 : -1); changed = true; }
      return !hit;
    });
    if (changed) { store.set('priceAlerts', S.priceAlerts); renderPriceAlerts(); drawPriceLines(); }
  }

  function renderPriceAlerts() {
    $('priceAlerts').innerHTML = S.priceAlerts.length ? S.priceAlerts.map((p, i) => `
      <li><span class="ico info">${p.above ? '↑' : '↓'}</span><span class="txt">${p.above ? 'כשהמחיר עולה מעל' : 'כשהמחיר יורד מתחת ל'} ${usd(p.price)}</span>
      <button type="button" class="del" data-del="${i}" aria-label="מחיקה">✕</button></li>`).join('')
      : '<li class="empty">אין התראות מחיר</li>';
  }

  function renderLog() {
    $('log').innerHTML = S.log.length ? S.log.map(e => `
      <li><span class="ico ${e.dir === 1 ? 'buy' : e.dir === -1 ? 'sell' : 'info'}">${e.dir === 1 ? '▲' : e.dir === -1 ? '▼' : '•'}</span>
      <span class="txt">${esc(e.title)}<small>${esc(e.body)} · ${dateTimeStr(e.t)}</small></span></li>`).join('')
      : '<li class="empty">עוד לא היו התראות. ההתראות יופיעו כאן ובטלפון.</li>';
  }

  function renderBadge() {
    const b = $('alertBadge');
    b.hidden = !unread; b.textContent = unread > 9 ? '9+' : unread;
  }

  function renderPerm() {
    const box = $('permBox');
    if (!('Notification' in window)) {
      box.innerHTML = '<span>הדפדפן הזה לא תומך בהתראות. באייפון — התקינו קודם את האתר למסך הבית (בלשונית מידע).</span>';
      return;
    }
    const p = Notification.permission;
    box.innerHTML = p === 'granted' ? '<span>✅ התראות לטלפון פעילות</span>'
      : p === 'denied' ? '<span>🚫 ההתראות חסומות. אפשר לשחרר בהגדרות האתר בדפדפן.</span>'
      : '<span>כדי לקבל התראות גם כשאתם בחלון אחר — אשרו התראות.</span><button type="button" class="btn gold" id="permBtn">הפעלת התראות</button>';
    const btn = $('permBtn');
    if (btn) btn.onclick = async () => { unlockAudio(); await Notification.requestPermission(); renderPerm(); };
  }

  let toastT;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3500);
  }

  /* ───── אירועים ───── */
  function setView(v) {
    S.view = v;
    document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.id === 'v-' + v));
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    if (v === 'alerts') { unread = 0; renderBadge(); }
    window.scrollTo({ top: 0 });
  }

  function setTf(tf) {
    S.tf = tf; store.set('tf', tf);
    document.querySelectorAll('#tfbar button').forEach(b => b.classList.toggle('active', b.dataset.tf === tf));
    seen = new Set(); lastLabel = null; analysis = null; candles = [];
    $('verdict').textContent = 'טוען…';
    feed.start(tf);
  }

  function init() {
    $('tfbar').innerHTML = Object.entries(TIMEFRAMES).map(([k, v]) => `<button type="button" data-tf="${k}">${v.label}</button>`).join('');
    $('tfbar').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.tf !== S.tf) setTf(b.dataset.tf); };
    $('tabs').onclick = e => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); };

    $('chartStrategy').innerHTML = '<option value="auto">השיטה הכי רווחית</option>' + STRATEGIES.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    $('chartStrategy').value = S.chartStrategy;
    $('chartStrategy').onchange = e => { S.chartStrategy = e.target.value; store.set('chartStrategy', S.chartStrategy); drawChart(); };
    $('methodSort').onchange = renderMethods;

    $('methods').addEventListener('change', e => {
      const id = e.target.dataset.toggle;
      if (!id) return;
      S.enabled = e.target.checked ? [...new Set([...S.enabled, id])] : S.enabled.filter(x => x !== id);
      store.set('enabled', S.enabled);
      recompute(); renderAll();
    });

    for (const [id, key] of [['alSignals', 'signals'], ['alConsensus', 'consensus'], ['alSound', 'sound'], ['alVibrate', 'vibrate']]) {
      $(id).checked = S.alerts[key];
      $(id).onchange = e => { S.alerts[key] = e.target.checked; store.set('alerts', S.alerts); if (key === 'sound') unlockAudio(); };
    }
    $('testAlert').onclick = () => { unlockAudio(); notify('🔔 התראת בדיקה', 'ככה תיראה התראה על איתות חדש', 1); };
    $('clearLog').onclick = () => { S.log = []; store.set('log', S.log); renderLog(); };

    $('priceForm').onsubmit = e => {
      e.preventDefault();
      const v = parseFloat($('priceInput').value);
      const cur = candles[candles.length - 1]?.close;
      if (!isFinite(v) || !cur) return;
      S.priceAlerts.push({ price: v, above: v > cur });
      store.set('priceAlerts', S.priceAlerts);
      $('priceInput').value = '';
      renderPriceAlerts(); drawPriceLines();
      toast(`התראה תישלח כשהזהב ${v > cur ? 'יעלה מעל' : 'ירד מתחת ל'} $${fmt(v)}`);
    };
    $('priceAlerts').onclick = e => {
      const i = e.target.dataset.del;
      if (i === undefined) return;
      S.priceAlerts.splice(+i, 1); store.set('priceAlerts', S.priceAlerts); renderPriceAlerts(); drawPriceLines();
    };

    document.addEventListener('pointerdown', unlockAudio, { once: true });

    // התקנה כאפליקציה (אנדרואיד / כרום)
    let deferred = null;
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('installBtn').hidden = false; });
    $('installBtn').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('installBtn').hidden = true; };

    // חזרה לאפליקציה אחרי זמן ברקע — טוענים מחדש כדי לא לפספס נרות
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60000) feed.start();
    });

    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

    initChart();
    renderPerm(); renderPriceAlerts(); renderLog();
    setTf(TIMEFRAMES[S.tf] ? S.tf : '5m');
  }

  init();
}
