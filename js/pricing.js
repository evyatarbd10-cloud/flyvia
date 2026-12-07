/* FlyVia — מודל הערכת מחירי טיסות.
   המחירים הם הערכה המבוססת על מרחק, שוקי לואו-קוסט, עונתיות וזמן עד ההמראה.
   לכל טיסה יש קישור לחיפוש המחיר האמיתי. */

const CURRENCIES = {
  ILS: { sym: '₪', perILS: 1 },
  USD: { sym: '$', perILS: 1 / 3.65 },
  EUR: { sym: '€', perILS: 1 / 3.95 },
};

const SEASON = {
  // ינו ... דצמ
  europe:   [0.80, 0.75, 0.85, 0.95, 1.00, 1.15, 1.40, 1.40, 1.05, 0.95, 0.80, 1.20],
  mideast:  [0.95, 0.90, 1.00, 1.10, 0.95, 0.95, 1.15, 1.15, 1.00, 1.10, 1.00, 1.15],
  asia:     [1.20, 1.10, 1.00, 1.00, 0.85, 0.85, 0.95, 0.95, 0.85, 0.90, 1.00, 1.25],
  africa:   [1.10, 1.00, 0.95, 0.90, 0.90, 1.00, 1.15, 1.15, 1.00, 0.95, 1.00, 1.20],
  namerica: [0.90, 0.85, 0.95, 1.00, 1.05, 1.20, 1.30, 1.25, 1.00, 0.95, 1.00, 1.25],
  latam:    [1.20, 1.10, 1.00, 0.95, 0.90, 0.95, 1.10, 1.05, 0.90, 0.90, 1.00, 1.25],
  oceania:  [1.20, 1.10, 1.00, 0.95, 0.90, 0.95, 1.05, 1.00, 0.95, 1.00, 1.05, 1.30],
};

function haversineKm(a, b) {
  const R = 6371, toRad = x => x * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* hash דטרמיניסטי → [0,1) כדי שאותו מסלול באותו חודש יקבל תמיד אותו מחיר */
function hash01(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}

function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function fmtISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDays(iso, n) { const d = parseDate(iso); d.setDate(d.getDate() + n); return fmtISO(d); }

const _distCache = new Map();
function distance(a, b) {
  const k = a.code < b.code ? a.code + b.code : b.code + a.code;
  let v = _distCache.get(k);
  if (v === undefined) { v = haversineKm(a, b); _distCache.set(k, v); }
  return v;
}

/* מחיר משוער לנוסע אחד, כיוון אחד, ב-₪ */
function flightPrice(a, b, isoDate, today = new Date()) {
  const d = distance(a, b);
  let base = d < 2000 ? 120 + 0.27 * d : 660 + 0.16 * (d - 2000);
  let f = 1;
  if (a.market === b.market && MARKETS[a.market]) f *= MARKETS[a.market];
  else if ((a.market === 'me' && b.market === 'eu') || (a.market === 'eu' && b.market === 'me')) f *= 0.8;
  else if (a.region !== b.region && d > 4500) f *= 1.05;
  const date = parseDate(isoDate);
  const month = date.getMonth();
  f *= (SEASON[b.region] || SEASON.europe)[month];
  f *= 0.82 + 0.36 * hash01(a.code + b.code + month);
  const lead = (date - today) / 86400000;
  if (lead < 14) f *= 1.35; else if (lead < 30) f *= 1.12;
  return Math.max(110, Math.round(base * f / 5) * 5);
}

function flightInfo(a, b) {
  const d = distance(a, b);
  const sameMarket = a.market === b.market;
  const stop = d > 7800 || (d > 4200 && !sameMarket && hash01(b.code + a.code) < 0.55);
  const hours = d / 780 + 0.6 + (stop ? 2.5 : 0);
  return { km: Math.round(d), stop, hours };
}

function fmtDuration(h) {
  const total = Math.round(h * 12) * 5, hh = Math.floor(total / 60), mm = total % 60;
  if (!hh) return `${mm} ד׳`;
  return mm ? `${hh} ש׳ ${mm} ד׳` : `${hh} ש׳`;
}

function searchLinks(a, b, isoDate, travelers) {
  const [y, m, d] = isoDate.split('-');
  return {
    google: `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${a.code} to ${b.code} on ${isoDate} one way ${travelers} adults`)}&hl=he`,
    skyscanner: `https://www.skyscanner.co.il/transport/flights/${a.code.toLowerCase()}/${b.code.toLowerCase()}/${y.slice(2)}${m}${d}/?adultsv2=${travelers}&rtn=0`,
  };
}
