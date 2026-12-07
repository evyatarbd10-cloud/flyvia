/* הגדרות שרת. כל המפתחות נקראים רק כאן ולא נשלחים לדפדפן. */
const env = (k: string) => (process.env[k] || '').trim();

export const config = {
  port: Number(env('PORT')) || 8080,
  dataProvider: (env('DATA_PROVIDER') || (env('OANDA_API_TOKEN') && env('OANDA_ACCOUNT_ID') ? 'oanda' : env('TWELVEDATA_API_KEY') ? 'twelvedata' : 'hybrid')) as 'oanda' | 'binance' | 'simulated' | 'twelvedata' | 'hybrid',
  oanda: { token: env('OANDA_API_TOKEN'), accountId: env('OANDA_ACCOUNT_ID'), env: env('OANDA_ENV') === 'live' ? 'live' : 'practice' },
  // תוכנית חינמית: 800 בקשות ליום ⇒ משיכה כל 120 שניות (~720 ביום). במנוי בתשלום אפשר להוריד (למשל 10)
  twelvedata: { key: env('TWELVEDATA_API_KEY'), pollSec: Math.max(5, Number(env('TWELVEDATA_POLL_SEC')) || 120), base: env('TWELVEDATA_BASE_URL') || 'https://api.twelvedata.com' },
  supabase: { url: env('SUPABASE_URL').replace(/\/$/, ''), key: env('SUPABASE_SERVICE_ROLE_KEY') },
  dataDir: env('DATA_DIR') || 'data',
  openaiKey: env('OPENAI_API_KEY'),
  telegram: {
    token: env('TELEGRAM_BOT_TOKEN'),
    chatIds: env('TELEGRAM_CHAT_ID').split(/[,\s]+/).filter(Boolean),
    // ברירת מחדל בלי 5 דקות — שם יש הרבה איתותים. אפשר להוסיף: TELEGRAM_HORIZONS=5m,15m,1h,4h,24h
    horizons: (env('TELEGRAM_HORIZONS') || '15m,1h,4h,24h').split(/[,\s]+/).filter(h => ['5m', '15m', '1h', '4h', '24h'].includes(h)) as ('5m' | '15m' | '1h' | '4h' | '24h')[],
    tz: env('TELEGRAM_TZ') || 'Asia/Jerusalem',
    apiBase: env('TELEGRAM_API_URL') || 'https://api.telegram.org',
  },
  // כתובת האתר לקישורים בהודעות (Railway מגדיר RAILWAY_PUBLIC_DOMAIN אוטומטית)
  publicUrl: env('PUBLIC_URL') || (env('RAILWAY_PUBLIC_DOMAIN') ? `https://${env('RAILWAY_PUBLIC_DOMAIN')}` : ''),
  // מינימום עסקאות ביום: בשעות האלה (שעון ישראל, ימים א׳–ה׳ בלילה עד ו׳) — אם היו פחות איתותים מהמספר הסידורי, נבחרת "עסקת היום".
  // DAILY_PICKS=off מבטל. דוגמה: DAILY_PICKS=10:00,16:00
  dailyPicks: (env('DAILY_PICKS') || '10:00,16:00').toLowerCase() === 'off' ? [] : (env('DAILY_PICKS') || '10:00,16:00').split(/[,\s]+/).filter(x => /^\d{1,2}:\d{2}$/.test(x)).map(x => { const [h, m] = x.split(':').map(Number); return h * 60 + m; }).sort((a, b) => a - b),
  dailyPickTz: env('DAILY_PICKS_TZ') || env('TELEGRAM_TZ') || 'Asia/Jerusalem',
  newsKey: env('NEWS_API_KEY'),
};

/** אילו שירותים מוגדרים — בלי לחשוף את המפתחות עצמם */
export function servicesStatus() {
  return [
    { id: 'oanda', configured: !!(config.oanda.token && config.oanda.accountId), required: 'OANDA_API_TOKEN + OANDA_ACCOUNT_ID', paid: false, phase: 1 },
    { id: 'twelvedata', configured: !!config.twelvedata.key, required: 'TWELVEDATA_API_KEY', paid: false, phase: 1 },
    { id: 'swissquote', configured: true, required: null, paid: false, phase: 1 },
    { id: 'binance', configured: true, required: null, paid: false, phase: 1 },
    { id: 'supabase', configured: !!(config.supabase.url && config.supabase.key), required: 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY', paid: false, phase: 1 },
    { id: 'openai', configured: !!config.openaiKey, required: 'OPENAI_API_KEY', paid: true, phase: 2 },
    { id: 'news', configured: !!config.newsKey, required: 'NEWS_API_KEY', paid: true, phase: 2 },
    { id: 'telegram', configured: !!(config.telegram.token && config.telegram.chatIds.length), required: 'TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID', paid: false, phase: 1 },
    { id: 'mt5', configured: false, required: 'MT5 bridge service', paid: false, phase: 4 },
  ];
}
