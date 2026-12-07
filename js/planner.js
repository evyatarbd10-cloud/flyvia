/* FlyVia — מנוע בניית הטיול.
   חיפוש Beam Search על גרף היעדים: בכל שלב מרחיבים את המסלולים המבטיחים ביותר
   ובוחרים את אלה שמשיגים הכי הרבה "ערך" (יעדים / התאמה לחוויות) בתוך התקציב. */

const SUMMER_PARTY = new Set(['JMK', 'IBZ', 'PMI', 'SPU', 'BUS', 'HER']);

function seasonalTags(dest, isoDate) {
  const m = parseDate(isoDate).getMonth() + 1;
  const tags = { ...dest.tags };
  const notes = [];
  if (tags.beach) {
    const northCold = dest.lat > 30 && [11, 12, 1, 2, 3].includes(m);
    const southCold = dest.lat < -28 && [5, 6, 7, 8, 9].includes(m);
    if (northCold || southCold) { tags.beach = Math.max(0, tags.beach - 2); notes.push('לא עונת רחצה'); }
  }
  if (tags.party && SUMMER_PARTY.has(dest.code) && [11, 12, 1, 2, 3, 4].includes(m)) {
    tags.party = Math.max(0, tags.party - 2); notes.push('חיי הלילה פעילים בעיקר בקיץ');
  }
  if (tags.ski) {
    const inSeason = dest.lat > 0 ? [12, 1, 2, 3, 4].includes(m) : [6, 7, 8, 9].includes(m);
    if (!inSeason) { tags.ski = 0; notes.push('מחוץ לעונת הסקי'); }
  }
  return { tags, notes };
}

/* כמה היעד מתאים לחוויות שנבחרו: 0..1, ו-null אם אינו מתאים כלל */
function interestMatch(dest, isoDate, interests) {
  if (!interests.length) return 1;
  const { tags } = seasonalTags(dest, isoDate);
  let sum = 0, best = 0;
  for (const k of interests) { const v = tags[k] || 0; sum += v; best = Math.max(best, v); }
  if (best < 2) return null;
  return sum / (3 * interests.length);
}

function planTrips(opts) {
  const {
    origin, budget, travelers = 1, startDate, tripDays, stayDays,
    roundTrip = true, mode = 'max', interests = [], musts = [], regions = [],
    includeStay = false, fillExtras = true, onePerCountry = true, today = new Date(),
  } = opts;

  const home = DEST_BY_CODE[origin];
  const endDate = addDays(startDate, tripDays);
  const maxStops = Math.min(12, Math.floor(tripDays / stayDays));
  if (maxStops < 1) return { error: 'מספר הימים בטיול קצר ממספר הימים המינימלי ליעד.' };

  const mustSet = new Set(musts);
  const regionSet = new Set(regions);
  const useInterests = mode === 'interests' || (mode === 'destinations' && interests.length > 0);

  let candidates = DESTINATIONS.filter(d => {
    if (d.code === origin) return false;
    if (mustSet.has(d.code)) return true;
    if (mode === 'destinations' && !fillExtras) return false;
    if (regionSet.size && !regionSet.has(d.region)) return false;
    if (useInterests && interests.length && !interests.some(k => (d.tags[k] || 0) >= 2)) return false;
    return true;
  });
  if (!candidates.length) return { error: 'אין יעדים שמתאימים לסינון שבחרת. נסו להוסיף אזורים או חוויות.' };

  const valueOf = (c, date) => {
    if (mustSet.has(c.code)) return 20;
    if (!useInterests) return 1;
    const m = interestMatch(c, date, interests);
    return m === null ? 0 : 1 + 2 * m;
  };

  const stayCost = (c, nights) => includeStay ? c.daily * nights * travelers : 0;
  const priceCache = new Map();
  const legPrice = (a, b, date) => {
    const k = a.code + b.code + date;
    let p = priceCache.get(k);
    if (p === undefined) { p = flightPrice(a, b, date, today) * travelers; priceCache.set(k, p); }
    return p;
  };
  const returnCost = c => roundTrip ? legPrice(c, home, endDate) : 0;

  const avgValue = candidates.reduce((s, c) => s + valueOf(c, startDate), 0) / candidates.length || 1;
  const lambda = (Math.min(maxStops, candidates.length) * avgValue) / budget;
  const rankOf = s => s.value - lambda * (s.cost + 0.6 * returnCost(s.cur));

  const BEAM = 400, EXPAND = 20, PER_LAST = 8;
  let beam = [{ path: [], cost: 0, value: 0, cur: home, visited: new Set(), countries: new Set() }];
  const solutions = [];

  for (let depth = 1; depth <= maxStops && beam.length; depth++) {
    const legDate = addDays(startDate, (depth - 1) * stayDays);
    const next = new Map();
    for (const st of beam) {
      const opts = [];
      for (const c of candidates) {
        if (st.visited.has(c.code)) continue;
        // טיול בכמה מדינות: לא חוזרים למדינה שכבר ביקרנו בה (חוץ מיעדי חובה)
        if (onePerCountry && !mustSet.has(c.code) && st.countries.has(c.cc)) continue;
        const v = valueOf(c, legDate);
        if (v <= 0) continue;
        const add = legPrice(st.cur, c, legDate) + stayCost(c, stayDays);
        if (st.cost + add > budget) continue;
        opts.push({ c, v, add, r: v - lambda * (add + 0.6 * returnCost(c)) });
      }
      opts.sort((x, y) => y.r - x.r);
      for (const o of opts.slice(0, EXPAND)) {
        const visited = new Set(st.visited); visited.add(o.c.code);
        const countries = new Set(st.countries); countries.add(o.c.cc);
        const ns = { path: [...st.path, o.c.code], cost: st.cost + o.add, value: st.value + o.v, cur: o.c, visited, countries };
        const key = [...visited].sort().join(',') + '|' + o.c.code;
        const prev = next.get(key);
        if (!prev || rankOf(ns) > rankOf(prev)) next.set(key, ns);
      }
    }
    const all = [...next.values()];
    // בדיקת סגירת מסלול: ימים שנותרו מתווספים ליעד האחרון + טיסה הביתה
    const leftover = tripDays - depth * stayDays;
    for (const st of all) {
      const total = st.cost + stayCost(st.cur, leftover) + returnCost(st.cur);
      if (total <= budget) solutions.push({ path: st.path, value: st.value, total });
    }
    all.sort((x, y) => rankOf(y) - rankOf(x));
    const perLast = new Map();
    beam = [];
    for (const st of all) {
      const n = perLast.get(st.cur.code) || 0;
      if (n >= PER_LAST) continue;
      perLast.set(st.cur.code, n + 1);
      beam.push(st);
      if (beam.length >= BEAM) break;
    }
  }

  if (!solutions.length) {
    let cheapest = null;
    for (const c of candidates) {
      const t = legPrice(home, c, startDate) + stayCost(c, tripDays) + returnCost(c);
      if (!cheapest || t < cheapest.total) cheapest = { dest: c, total: t };
    }
    return { error: 'התקציב לא מספיק אפילו ליעד אחד עם ההגדרות שבחרת.', cheapest };
  }

  solutions.sort((a, b) => (b.value - a.value) || (a.total - b.total));
  const chosen = [];
  const jaccard = (a, b) => {
    const A = new Set(a), inter = b.filter(x => A.has(x)).length;
    return inter / (a.length + b.length - inter);
  };
  for (const s of solutions) {
    if (chosen.length >= 3) break;
    if (chosen.some(c => jaccard(c.path, s.path) > 0.6)) continue;
    if (chosen.length && s.value < chosen[0].value * 0.55) continue;
    chosen.push(s);
  }

  const ctx = { home, startDate, tripDays, stayDays, travelers, roundTrip, includeStay, budget, interests, useInterests, mustSet, legPrice, stayCost, today };
  const trips = chosen.map(s => buildItinerary(s.path, ctx));
  const missing = musts.filter(m => !trips[0].stops.some(st => st.dest.code === m));
  return { trips, missing, candidatesCount: candidates.length, maxStops };
}

function allocateNights(n, tripDays, stayDays, spread) {
  const nights = Array(n).fill(stayDays);
  let left = tripDays - n * stayDays;
  if (!spread) { nights[n - 1] += left; return nights; }
  const each = Math.floor(left / n); left -= each * n;
  for (let i = 0; i < n; i++) nights[i] += each + (i < left ? 1 : 0);
  return nights;
}

function buildItinerary(path, ctx) {
  const build = spread => {
    const nights = allocateNights(path.length, ctx.tripDays, ctx.stayDays, spread);
    const legs = [], stops = [];
    let cur = ctx.home, date = ctx.startDate, flights = 0, stay = 0;
    path.forEach((code, i) => {
      const d = DEST_BY_CODE[code];
      const price = ctx.legPrice(cur, d, date);
      legs.push({ from: cur, to: d, date, price, pricePP: price / ctx.travelers, info: flightInfo(cur, d), links: searchLinks(cur, d, date, ctx.travelers) });
      flights += price;
      const sc = ctx.stayCost(d, nights[i]);
      stay += sc;
      const { tags, notes } = seasonalTags(d, date);
      const depart = addDays(date, nights[i]);
      stops.push({ dest: d, arrive: date, depart, nights: nights[i], stayCost: sc, tags, notes, must: ctx.mustSet.has(code) });
      cur = d; date = depart;
    });
    if (ctx.roundTrip) {
      const price = ctx.legPrice(cur, ctx.home, date);
      legs.push({ from: cur, to: ctx.home, date, price, pricePP: price / ctx.travelers, info: flightInfo(cur, ctx.home), links: searchLinks(cur, ctx.home, date, ctx.travelers), home: true });
      flights += price;
    }
    const total = flights + stay;
    return { legs, stops, flights, stay, total, remaining: ctx.budget - total, endDate: date };
  };
  const spread = build(true);
  return spread.total <= ctx.budget ? spread : build(false);
}

/* חוקר טיסות: כל היעדים מנקודת המוצא, עם מחיר משוער לתאריך */
function exploreFrom(origin, isoDate, travelers = 1, roundTripDays = 0, today = new Date()) {
  const home = DEST_BY_CODE[origin];
  return DESTINATIONS.filter(d => d.code !== origin).map(d => {
    let price = flightPrice(home, d, isoDate, today);
    if (roundTripDays) price += flightPrice(d, home, addDays(isoDate, roundTripDays), today);
    return { dest: d, price: price * travelers, info: flightInfo(home, d), season: seasonalTags(d, isoDate) };
  });
}

if (typeof module !== 'undefined') module.exports = { planTrips, exploreFrom };
