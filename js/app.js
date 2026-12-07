/* FlyVia — ממשק משתמש */
(() => {
  const $ = id => document.getElementById(id);
  const state = { mode: 'max', interests: new Set(), regions: new Set(), musts: [], exInterests: new Set(), exLimit: 24, result: null, active: 0, map: null, layer: null };

  /* ───── מטבע ───── */
  const cur = () => CURRENCIES[$('currency').value];
  const money = ils => {
    const c = cur();
    return c.sym + Math.round(ils * c.perILS).toLocaleString('he-IL');
  };
  const toILS = v => v / cur().perILS;
  const fmtDate = iso => parseDate(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'short' });
  const fmtDateLong = iso => parseDate(iso).toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ───── אתחול טופס ───── */
  function initForm() {
    const sorted = [...DESTINATIONS].sort((a, b) => a.name.localeCompare(b.name, 'he'));
    $('origin').innerHTML = sorted.map(d => `<option value="${d.code}">${flagEmoji(d.cc)} ${esc(d.name)} (${d.code})</option>`).join('');
    $('origin').value = 'TLV';
    $('destList').innerHTML = sorted.filter(d => d.code !== 'TLV').map(d => `<option value="${esc(d.name)} · ${esc(d.country)}"></option>`).join('');

    const start = new Date(); start.setDate(start.getDate() + 30);
    $('startDate').value = fmtISO(start);
    $('startDate').min = fmtISO(new Date());

    const chip = (key, label, set, onChange) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.textContent = label; b.dataset.key = key;
      b.onclick = () => { set.has(key) ? set.delete(key) : set.add(key); b.classList.toggle('on', set.has(key)); onChange && onChange(); };
      return b;
    };
    for (const [k, v] of Object.entries(INTERESTS)) {
      $('interestChips').append(chip(k, `${v.icon} ${v.label}`, state.interests));
      $('exInterestChips').append(chip(k, `${v.icon} ${v.label}`, state.exInterests, renderExplore));
    }
    for (const [k, v] of Object.entries(REGIONS)) {
      $('regionChips').append(chip(k, v, state.regions));
      $('exRegion').insertAdjacentHTML('beforeend', `<option value="${k}">${esc(v)}</option>`);
    }

    document.querySelectorAll('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode));

    $('mustAdd').onclick = addMustFromInput;
    $('mustInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addMustFromInput(); } });
    $('mustInput').addEventListener('change', addMustFromInput);

    $('planForm').addEventListener('submit', e => { e.preventDefault(); runPlan(); });
    $('shareBtn').onclick = shareLink;

    ['origin', 'startDate', 'travelers', 'exType', 'exRegion', 'exMax', 'exSort'].forEach(id => $(id).addEventListener('input', renderExplore));
    $('currency').addEventListener('change', () => { renderExplore(); if (state.result) renderResult(); });
  }

  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll('.mode').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    $('interestsBlock').hidden = mode === 'max';
    $('interestsTitle').textContent = mode === 'destinations' ? 'חוויות ליעדים הנוספים (לא חובה)' : 'מה בא לכם לעשות בטיול?';
    $('mustBlock').hidden = mode !== 'destinations';
  }

  function findDest(text) {
    const t = text.trim();
    if (!t) return null;
    const name = t.split(' · ')[0];
    return DESTINATIONS.find(d => d.name === name || d.code === t.toUpperCase())
      || DESTINATIONS.find(d => d.name.includes(name) || d.country.includes(name));
  }

  function addMustFromInput() {
    const d = findDest($('mustInput').value);
    if (!d) { if ($('mustInput').value.trim()) toast('לא מצאנו את היעד הזה במאגר'); return; }
    addMust(d.code);
    $('mustInput').value = '';
  }

  function addMust(code) {
    if (code === $('origin').value) { toast('זו נקודת היציאה שלכם 🙂'); return; }
    if (!state.musts.includes(code)) state.musts.push(code);
    renderMusts();
  }

  function renderMusts() {
    $('mustChips').innerHTML = '';
    for (const code of state.musts) {
      const d = DEST_BY_CODE[code];
      const el = document.createElement('span');
      el.className = 'chip must';
      el.innerHTML = `<button type="button" aria-label="הסרה">✕</button>${flagEmoji(d.cc)} ${esc(d.name)}`;
      el.querySelector('button').onclick = () => { state.musts = state.musts.filter(c => c !== code); renderMusts(); };
      $('mustChips').append(el);
    }
  }

  /* ───── הרצת המתכנן ───── */
  function readOpts() {
    return {
      origin: $('origin').value,
      budget: toILS(+$('budget').value),
      travelers: Math.max(1, +$('travelers').value || 1),
      startDate: $('startDate').value,
      tripDays: Math.max(1, +$('tripDays').value || 1),
      stayDays: Math.max(1, +$('stayDays').value || 1),
      roundTrip: $('roundTrip').checked,
      includeStay: $('includeStay').checked,
      fillExtras: $('fillExtras').checked,
      onePerCountry: $('onePerCountry').checked,
      mode: state.mode,
      interests: state.mode === 'max' ? [] : [...state.interests],
      musts: state.mode === 'destinations' ? state.musts.filter(c => c !== $('origin').value) : [],
      regions: [...state.regions],
    };
  }

  function runPlan() {
    const opts = readOpts();
    if (opts.mode === 'interests' && !opts.interests.length) { toast('בחרו לפחות חוויה אחת 🎯'); return; }
    if (opts.mode === 'destinations' && !opts.musts.length) { toast('הוסיפו לפחות יעד אחד 📍'); return; }
    const btn = $('planBtn');
    btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> בודקים אלפי מסלולים…';
    setTimeout(() => {
      try {
        state.result = planTrips(opts);
        state.opts = opts;
        state.active = 0;
        renderResult();
        $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } finally {
        btn.disabled = false; btn.textContent = '✈️ בנו לי טיול';
      }
    }, 30);
  }

  function renderResult() {
    const r = state.result, o = state.opts;
    $('results').hidden = false;
    const alert = $('resultsAlert');
    alert.hidden = true; alert.className = 'alert';

    if (r.error) {
      $('resultsTitle').textContent = 'לא הצלחנו לבנות טיול 😕';
      $('optionTabs').innerHTML = ''; $('summary').innerHTML = ''; $('timeline').innerHTML = '';
      alert.hidden = false; alert.classList.add('error');
      alert.innerHTML = esc(r.error) + (r.cheapest ? `<br>היעד הזול ביותר הוא <b>${esc(r.cheapest.dest.name)}</b> — בערך ${money(r.cheapest.total)}. נסו להגדיל את התקציב, לקצר את הטיול או להרחיב את האזורים.` : '');
      drawMap(null);
      return;
    }

    const modeTitle = { max: 'מקסימום יעדים', interests: 'לפי החוויות שבחרתם', destinations: 'לפי היעדים שבחרתם' }[o.mode];
    $('resultsTitle').textContent = `הטיול שלכם — ${modeTitle}`;

    $('optionTabs').innerHTML = r.trips.map((t, i) => `
      <button type="button" class="opt ${i === state.active ? 'active' : ''}" data-i="${i}">
        <b>אופציה ${i + 1}: ${countriesOf(t)} מדינות · ${t.stops.length} יעדים</b>
        <small>${money(t.total)} · ${t.stops.slice(0, 3).map(s => esc(s.dest.name)).join(', ')}${t.stops.length > 3 ? '…' : ''}</small>
      </button>`).join('');
    $('optionTabs').querySelectorAll('.opt').forEach(b => b.onclick = () => { state.active = +b.dataset.i; renderResult(); });

    if (r.missing.length) {
      alert.hidden = false;
      alert.innerHTML = `⚠️ בתקציב הזה לא הצלחנו להכניס את: <b>${r.missing.map(c => esc(DEST_BY_CODE[c].name)).join(', ')}</b>. נסו להגדיל תקציב או להאריך את הטיול.`;
    }

    const trip = r.trips[state.active];
    renderSummary(trip, o);
    renderTimeline(trip, o);
    drawMap(trip, o);
  }

  const countriesOf = t => new Set(t.stops.map(s => s.dest.cc)).size;

  function renderSummary(t, o) {
    const pctF = Math.min(100, t.flights / o.budget * 100), pctS = Math.min(100 - pctF, t.stay / o.budget * 100);
    const home = DEST_BY_CODE[o.origin];
    const countries = countriesOf(t);
    const multi = multiCityLinks(t.legs, o.travelers);
    const avgLeg = t.flights / t.legs.length;
    $('summary').innerHTML = `
      <div class="big-number">${countries} מדינות</div>
      <div class="muted" style="margin-top:6px">${t.stops.length} יעדים · ${o.tripDays} ימים · ${o.travelers > 1 ? o.travelers + ' נוסעים' : 'נוסע/ת אחד/ת'}</div>
      <div class="stats">
        <div class="stat"><b>${money(t.flights)}</b><small>סה״כ טיסות</small></div>
        <div class="stat"><b>${money(Math.max(0, t.remaining))}</b><small>נשאר מהתקציב</small></div>
        <div class="stat"><b>${t.legs.length}</b><small>טיסות</small></div>
        <div class="stat"><b>${money(avgLeg / o.travelers)}</b><small>ממוצע לטיסה לנוסע</small></div>
        ${o.includeStay ? `<div class="stat" style="grid-column:1/-1"><b>${money(t.stay)}</b><small>שהייה משוערת (לינה ואוכל)</small></div>` : ''}
      </div>
      <div class="budget-bar"><div class="f" style="width:${pctF}%"></div><div class="s" style="width:${pctS}%"></div></div>
      <div class="legend">
        <span><i style="background:var(--coral)"></i>טיסות</span>
        ${o.includeStay ? '<span><i style="background:var(--teal)"></i>שהייה</span>' : ''}
        <span><i style="background:var(--line)"></i>יתרה</span>
        <span>מתוך ${money(o.budget)}</span>
      </div>
      <div class="route-line">${[home, ...t.stops.map(s => s.dest), ...(o.roundTrip ? [home] : [])].map(d => `<span>${flagEmoji(d.cc)} ${esc(d.name)}</span>`).join(' ← ')}</div>
      ${multi.length ? `<div class="multi"><b>💡 חפשו את כל המסלול ככרטיס אחד</b><small>לפעמים כרטיס רב-יעדים זול יותר מטיסות נפרדות — שווה להשוות:</small><div class="links">${linksHTML(multi)}</div></div>` : ''}`;
  }

  const linksHTML = links => links.map(l => `<a href="${l.url}" target="_blank" rel="noopener">${esc(l.name)}</a>`).join('');

  function legHTML(leg, o) {
    return `<li class="${leg.home ? 'home' : ''}" data-icon="${leg.home ? '🏠' : '✈️'}">
      <div class="leg">
        <span class="route">${esc(leg.from.name)} ← ${esc(leg.to.name)}</span>
        <span>${fmtDateLong(leg.date)}</span>
        <span>~${fmtDuration(leg.info.hours)}</span>
        ${leg.info.stop ? '<span class="tag-stop">כנראה עם עצירת ביניים</span>' : '<span>טיסה ישירה אפשרית</span>'}
        <span class="price">${money(leg.price)}${o.travelers > 1 ? ` <small style="font-weight:400;color:var(--muted)">(${money(leg.pricePP)} לנוסע)</small>` : ''}</span>
        <span class="links"><b>השוו מחיר ב:</b>${linksHTML(leg.links)}</span>
      </div>
    </li>`;
  }

  function stopHTML(s, i, o) {
    const sel = new Set(o.interests);
    const tags = Object.entries(s.tags).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1])
      .map(([k]) => `<span class="${sel.has(k) ? 'hit' : ''}">${INTERESTS[k].icon} ${INTERESTS[k].label}</span>`).join('');
    return `<li class="stop" data-icon="${i + 1}">
      <div class="stop-card">
        <h4>${flagEmoji(s.dest.cc)} ${esc(s.dest.name)}, ${esc(s.dest.country)}${s.must ? '<span class="must-badge">ברשימה שלכם</span>' : ''}</h4>
        <div class="meta">${fmtDate(s.arrive)} – ${fmtDate(s.depart)} · ${s.nights} לילות · שהייה משוערת ~${money(s.dest.daily)} ליום לאדם</div>
        <p>${esc(s.dest.blurb)}</p>
        <div class="stop-tags">${tags}</div>
        ${s.notes.length ? `<div class="note">ℹ️ ${s.notes.map(esc).join(' · ')}</div>` : ''}
      </div>
    </li>`;
  }

  function renderTimeline(t, o) {
    let html = '';
    t.stops.forEach((s, i) => { html += legHTML(t.legs[i], o) + stopHTML(s, i, o); });
    if (o.roundTrip) html += legHTML(t.legs[t.legs.length - 1], o);
    $('timeline').innerHTML = html;
  }

  /* ───── מפה ───── */
  function arcPoints(a, b) {
    let lon2 = b.lon;
    if (lon2 - a.lon > 180) lon2 -= 360; else if (a.lon - lon2 > 180) lon2 += 360;
    const pts = [], n = 32;
    const dx = lon2 - a.lon, dy = b.lat - a.lat;
    const bend = Math.min(0.25, 12 / (Math.hypot(dx, dy) || 1)) + 0.12;
    const cx = (a.lon + lon2) / 2 - dy * bend, cy = (a.lat + b.lat) / 2 + dx * bend;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([(1 - t) ** 2 * a.lat + 2 * (1 - t) * t * cy + t * t * b.lat, (1 - t) ** 2 * a.lon + 2 * (1 - t) * t * cx + t * t * lon2]);
    }
    return pts;
  }

  function drawMap(trip, o) {
    if (typeof L === 'undefined') {
      $('map').innerHTML = '<div class="map-fallback">המפה לא נטענה (אין חיבור ל-unpkg)</div>';
      return;
    }
    if (!state.map) {
      state.map = L.map('map', { worldCopyJump: true, scrollWheelZoom: false }).setView([30, 30], 2);
      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 10,
      }).addTo(state.map);
    }
    if (state.layer) state.layer.remove();
    state.layer = L.layerGroup().addTo(state.map);
    setTimeout(() => state.map.invalidateSize(), 50);
    if (!trip) return;

    const all = [];
    let prevLon = null;
    const norm = d => { // שמירה על רציפות סביב קו התאריך
      let lon = d.lon;
      if (prevLon !== null) { while (lon - prevLon > 180) lon -= 360; while (prevLon - lon > 180) lon += 360; }
      prevLon = lon;
      return { ...d, lon };
    };
    const home = norm(DEST_BY_CODE[o.origin]);
    const seq = [home, ...trip.stops.map(s => norm(s.dest))];
    if (o.roundTrip) seq.push(norm(DEST_BY_CODE[o.origin]));

    for (let i = 0; i < seq.length - 1; i++) {
      const pts = arcPoints(seq[i], seq[i + 1]);
      all.push(...pts);
      L.polyline(pts, { color: i === seq.length - 2 && o.roundTrip ? '#1b2f5a' : '#ff5a5f', weight: 3, opacity: .85, dashArray: '6 6' }).addTo(state.layer);
    }
    const mk = (d, label, cls, popup) => L.marker([d.lat, d.lon], {
      icon: L.divIcon({ className: '', html: `<div class="map-label ${cls}">${label}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
    }).bindPopup(popup).addTo(state.layer);
    mk(home, '🏠', 'home', `<b>${esc(home.name)}</b><br>נקודת יציאה`);
    trip.stops.forEach((s, i) => mk(seq[i + 1], i + 1, '', `<b>${esc(s.dest.name)}</b><br>${fmtDate(s.arrive)} · ${s.nights} לילות`));
    state.map.fitBounds(L.latLngBounds(all), { padding: [30, 30], maxZoom: 6 });
  }

  /* ───── חוקר טיסות ───── */
  function renderExplore() {
    const origin = $('origin').value;
    const date = $('startDate').value;
    if (!date) return;
    const rt = +$('exType').value;
    const region = $('exRegion').value;
    const maxP = $('exMax').value ? toILS(+$('exMax').value) : Infinity;
    const ints = [...state.exInterests];
    let list = exploreFrom(origin, date, 1, rt);
    list.forEach(x => { x.match = ints.length ? interestMatch(x.dest, date, ints) : 0; });
    list = list.filter(x => (!region || x.dest.region === region) && x.price <= maxP && (!ints.length || x.match !== null));
    const sort = $('exSort').value;
    list.sort({
      price: (a, b) => a.price - b.price,
      dist: (a, b) => a.info.km - b.info.km,
      match: (a, b) => (b.match - a.match) || (a.price - b.price),
      name: (a, b) => a.dest.name.localeCompare(b.dest.name, 'he'),
    }[sort]);
    const grid = $('exploreGrid');
    if (!list.length) { grid.innerHTML = '<div class="empty">אין יעדים שמתאימים לסינון 🤷‍♂️</div>'; return; }
    const total = list.length;
    list = list.slice(0, state.exLimit);
    grid.innerHTML = list.map(x => {
      const d = x.dest;
      const icons = Object.entries(x.season.tags).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1]).map(([k]) => INTERESTS[k].icon).join('');
      return `<button type="button" class="dest-card" data-code="${d.code}" title="הוספה לטיול">
        <div class="top"><h4>${flagEmoji(d.cc)} ${esc(d.name)}</h4><span class="price">${money(x.price)}</span></div>
        <div class="sub">${esc(d.country)} · ${x.info.km.toLocaleString('he-IL')} ק״מ · ~${fmtDuration(x.info.hours)}${x.info.stop ? ' · עם עצירה' : ''}</div>
        <div class="icons">${icons}</div>
        <div class="blurb">${esc(d.blurb)}</div>
        ${x.season.notes.length ? `<div class="note">ℹ️ ${x.season.notes.map(esc).join(' · ')}</div>` : ''}
      </button>`;
    }).join('') + (total > list.length ? `<button type="button" class="btn ghost more" id="exMore">הצגת עוד יעדים (${total - list.length})</button>` : '');
    if ($('exMore')) $('exMore').onclick = () => { state.exLimit += 24; renderExplore(); };
    grid.querySelectorAll('.dest-card').forEach(c => c.onclick = () => {
      setMode('destinations');
      addMust(c.dataset.code);
      toast(`${DEST_BY_CODE[c.dataset.code].name} נוסף לרשימת היעדים ✓`);
      $('planner').scrollIntoView({ behavior: 'smooth' });
    });
  }

  /* ───── שיתוף בקישור ───── */
  function shareLink() {
    const p = new URLSearchParams({
      o: $('origin').value, b: $('budget').value, c: $('currency').value, t: $('travelers').value,
      d: $('startDate').value, n: $('tripDays').value, s: $('stayDays').value, m: state.mode,
      rt: $('roundTrip').checked ? 1 : 0, st: $('includeStay').checked ? 1 : 0, pc: $('onePerCountry').checked ? 1 : 0, fx: $('fillExtras').checked ? 1 : 0,
    });
    if (state.interests.size) p.set('i', [...state.interests].join(','));
    if (state.regions.size) p.set('r', [...state.regions].join(','));
    if (state.musts.length) p.set('w', state.musts.join(','));
    const url = `${location.origin}${location.pathname}?${p}`;
    history.replaceState(null, '', url);
    (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
      .then(() => toast('הקישור הועתק ✓'), () => toast('הקישור נמצא בשורת הכתובת'));
  }

  function loadFromURL() {
    const p = new URLSearchParams(location.search);
    if (!p.has('o')) return false;
    const set = (id, k) => { if (p.has(k)) $(id).value = p.get(k); };
    set('currency', 'c'); set('budget', 'b'); set('travelers', 't'); set('tripDays', 'n'); set('stayDays', 's');
    if (DEST_BY_CODE[p.get('o')]) $('origin').value = p.get('o');
    if (p.get('d') && p.get('d') >= fmtISO(new Date())) $('startDate').value = p.get('d');
    $('roundTrip').checked = p.get('rt') !== '0';
    $('includeStay').checked = p.get('st') === '1';
    $('onePerCountry').checked = p.get('pc') !== '0';
    $('fillExtras').checked = p.get('fx') !== '0';
    const toggle = (container, set, list) => (list || '').split(',').filter(Boolean).forEach(k => {
      const b = $(container).querySelector(`[data-key="${k}"]`);
      if (b) { set.add(k); b.classList.add('on'); }
    });
    toggle('interestChips', state.interests, p.get('i'));
    toggle('regionChips', state.regions, p.get('r'));
    (p.get('w') || '').split(',').filter(c => DEST_BY_CODE[c]).forEach(addMust);
    setMode(['max', 'interests', 'destinations'].includes(p.get('m')) ? p.get('m') : 'max');
    return true;
  }

  initForm();
  setMode('max');
  renderExplore();
  if (loadFromURL()) { renderExplore(); runPlan(); }
})();
