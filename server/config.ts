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
    { id: 'telegram', configured: false, required: 'TELEGRAM_BOT_TOKEN', paid: false, phase: 3 },
    { id: 'mt5', configured: false, required: 'MT5 bridge service', paid: false, phase: 4 },
  ];
}
