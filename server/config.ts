/* הגדרות שרת. כל המפתחות נקראים רק כאן ולא נשלחים לדפדפן. */
const env = (k: string) => (process.env[k] || '').trim();

const num = (k: string, d: number) => { const v = Number(env(k)); return env(k) !== '' && isFinite(v) ? v : d; };

/** התחלה מחדש: עסקאות שנפתחו לפני הרגע הזה לא נכנסות לאתר, לסטטיסטיקות ולדמו האוטומטי.
    הן לא נמחקות — נשארות שמורות בבסיס הנתונים. TRADES_SINCE=ISO לשינוי */
const EPOCH_DEFAULT = '2026-12-09T14:40:00Z';

export const config = {
  epoch: (Date.parse(process.env.TRADES_SINCE || EPOCH_DEFAULT) || 0) / 1000,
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
    // ברירת מחדל: כל הטווחים — הודעה על כל עסקה שהאתר סופר. לצמצום: TELEGRAM_HORIZONS=15m,1h,4h,24h
    horizons: (env('TELEGRAM_HORIZONS') || '5m,15m,1h,4h,24h').split(/[,\s]+/).filter(h => ['5m', '15m', '1h', '4h', '24h'].includes(h)) as ('5m' | '15m' | '1h' | '4h' | '24h')[],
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
  /** מפתח מנהל לאישור אסטרטגיות (האתר ציבורי — בלי מפתח אי אפשר לאשר). מוגדר ב-Railway בלבד */
  /** קידום סטופ: כל TRAIL_PIPS פיפס לטובה הסטופ מתקדם באותו מרחק (1 פיפ = PIP_SIZE דולר; בזהב 0.1). 0 = כבוי. חל רק על עסקאות חדשות */
  trail: { pips: num('TRAIL_PIPS', 30), pip: num('PIP_SIZE', 0.1) },
  /** הסטופ עובר לכניסה רק ב-TP של המספר הזה (2 = TP2), ומשם העסקה נספרת כהצלחה */
  /** הפסקה בין עסקאות: כל עוד עסקה פתוחה, ובמשך cooldownMin דקות אחרי שעסקה נסגרה — לא נפתחת עסקה נוספת,
      אלא אם איכות האיתות לפחות minQuality (הזדמנות חריגה). ‏0 = בלי הפסקה אחרי סגירה */
  spacing: { cooldownMin: Math.max(0, num('COOLDOWN_MIN', 15)), minQuality: num('STACK_MIN_QUALITY', 101) },
  /** מאיזה טווח נלקחים הכניסה, הסטופ והיעדים לכל העסקאות ('5m' = אותם מרחקים כמו בעסקאות 5 דקות). '' = כל טווח לפי עצמו */
  levelsTf: (process.env.TRADE_LEVELS_TF ?? '5m') as '' | '5m' | '15m' | '1h',
  beAt: Math.min(3, Math.max(1, Math.round(num('BE_AT_TP', 2)))),
  adminToken: env('ADMIN_TOKEN'),
  /** Smart Trade Filter: מגבלות עצירה (ב-R נטו של עסקאות המנוע) ולוח שנה כלכלי */
  /** חשבון דמו אוטומטי: כל עסקה שהמערכת שולחת נפתחת בו בזמן אמת. AUTO_DEMO=off לכיבוי */
  autoDemo: { enabled: (env('AUTO_DEMO') || 'on').toLowerCase() !== 'off', riskPct: Math.min(5, Math.max(0.1, num('AUTO_DEMO_RISK_PCT', 1))) },
  stf: {
    /** monitor = מעקב בלבד: כל עסקאות המנוע נפתחות, והסינון רק מדרג ורושם (כדי ללמוד אם היה עוזר). enforce = רק עסקאות מאושרות */
    mode: (env('STF_MODE') || 'monitor').toLowerCase() === 'enforce' ? 'enforce' as const : 'monitor' as const,
    newsUrl: (env('STF_NEWS_URL') || 'https://nfs.faireconomy.media/ff_calendar_thisweek.json').toLowerCase() === 'off' ? '' : (env('STF_NEWS_URL') || 'https://nfs.faireconomy.media/ff_calendar_thisweek.json'),
    maxDailyLossR: num('STF_MAX_DAILY_LOSS_R', 3),
    maxConsecLosses: num('STF_MAX_CONSEC_LOSSES', 4),
    degradeN: num('STF_DEGRADE_N', 20),
    degradeR: num('STF_DEGRADE_R', -0.3),
    /** כמה החלטות עם תוצאה צריך בבדיקת הדמו של גרסה מוצעת */
    demoMin: num('STF_DEMO_MIN', 30),
  },
  research: {
    enabled: (env('RESEARCH_ENABLED') || 'on').toLowerCase() !== 'off',
    dataSource: (env('RESEARCH_DATA') || (env('DATA_PROVIDER') === 'simulated' ? 'simulated' : 'binance')) as 'binance' | 'simulated',
    intervalH: num('RESEARCH_INTERVAL_H', 12),
    /** כמה שילובים נבדקים בכל מחזור — מגביל התאמת יתר ומשאבי מחשוב */
    budget: num('RESEARCH_BUDGET', 120),
    days5m: num('RESEARCH_DAYS_5M', 180),
    days15m: num('RESEARCH_DAYS_15M', 365),
    days1h: num('RESEARCH_DAYS_1H', 730),
    costs: { spread: num('RESEARCH_SPREAD', 0.35), slippage: num('RESEARCH_SLIPPAGE', 0.1), commission: num('RESEARCH_COMMISSION', 0) },
    /** תנאי אישור — ניתנים לשינוי לצורכי מחקר. שיטת המדידה עצמה לא משתנה */
    criteria: {
      minWinRate: num('RESEARCH_MIN_WINRATE', 0.45), // החלטת המשתמש (09.12): 45% הצלחה מספיקים — כל שאר תנאי הרווחיות נשארים
      minPF: num('RESEARCH_MIN_PF', 1.5),
      minTrades: num('RESEARCH_MIN_TRADES', 300),
      maxDD: num('RESEARCH_MAX_DD_R', 25),
      minWfShare: num('RESEARCH_MIN_WF', 0.8),
      minRobust: num('RESEARCH_MIN_ROBUST', 0.75),
      forwardMin: num('RESEARCH_FORWARD_MIN', 30),
    },
  },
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
