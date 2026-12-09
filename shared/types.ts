/* GOLD AI — טיפוסים משותפים לשרת ולדפדפן */

export const TFS = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'] as const;
export type TF = (typeof TFS)[number];
export const TF_SEC: Record<TF, number> = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '4h': 14400, '1d': 86400 };

export interface Candle {
  time: number; // שניות UTC, פתיחת הנר
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  complete: boolean;
}

export interface Tick { time: number; bid: number; ask: number; mid: number }

export type Dir = 1 | -1;

/** טקסט מתורגם: מפתח במילון + פרמטרים. המנוע לא כותב טקסט חופשי — רק מבנים */
export interface Msg { key: string; p?: Record<string, string | number> }

export interface Level { price: number; kind: 'support' | 'resistance'; touches: number; lastIdx: number }
export interface Zone {
  id: string;
  type: 'fvg' | 'ob' | 'liquidity';
  dir: Dir; // 1 = שורי (ביקוש / תמיכה), -1 = דובי
  top: number;
  bottom: number;
  startIdx: number;
  startTime: number;
  state: 'fresh' | 'mitigated' | 'swept';
  label: string; // קיצור לגרף
}
export interface StructureEvent { type: 'BOS' | 'CHoCH'; dir: Dir; idx: number; time: number; level: number; swingIdx: number }
export interface Swing { idx: number; time: number; price: number; type: 'high' | 'low' }
export interface Pattern { idx: number; time: number; dir: Dir | 0; name: string }
export interface Breakout { idx: number; time: number; dir: Dir; level: number; kind: 'breakout' | 'false' }
export interface Fib { from: number; to: number; dir: Dir; fromTime: number; toTime: number; levels: { r: number; price: number }[] }

export type MarketState = 'bullish' | 'bearish' | 'range';

export interface Analysis {
  tf: TF;
  time: number; // זמן הנר הסגור האחרון שנותח
  price: number;
  atr: number;
  rsi: number;
  macd: { line: number; signal: number; hist: number; histPrev: number };
  ema: { e20: number; e50: number; e200: number | null };
  series: { ema20: (number | null)[]; ema50: (number | null)[]; ema200: (number | null)[]; times: number[] };
  state: MarketState;
  stateReasons: Msg[];
  trend: Dir | 0; // לפי מבנה השוק
  swings: Swing[];
  structure: StructureEvent[];
  levels: Level[];
  zones: Zone[];
  patterns: Pattern[];
  breakouts: Breakout[];
  fib: Fib | null;
  dayHigh: number;
  dayLow: number;
}

export type Horizon = '5m' | '15m' | '1h' | '4h' | '24h';
export const HORIZONS: Horizon[] = ['5m', '15m', '1h', '4h', '24h'];

export interface Factor { key: string; score: number; weight: number; p?: Record<string, string | number> }

export interface Forecast {
  /** איתות שלא נפתח כעסקה בגלל הפסקה: עסקה אחרת עדיין פתוחה, או זמן קצר אחרי שעסקה נסגרה */
  paused?: Msg;
  horizon: Horizon;
  tf: TF;
  htf: TF;
  time: number; // זמן הנתונים שעליהם התבססה התחזית
  createdAt: number;
  price: number;
  direction: 'LONG' | 'SHORT' | 'WAIT';
  score: number; // -1..1
  quality: number; // 0..100 — התאמה בין האינדיקטורים, לא הסתברות
  entry: [number, number] | null;
  sl: number | null;
  /** TP2 — היעד הראשי לפי הרמות (נשמר לתאימות) */
  tp: number | null;
  /** שלושה יעדים: שליש נסגר בכל אחד, אחרי TP1 הסטופ עובר לכניסה. תחזיות ישנות — בלי */
  tps?: [number, number, number] | null;
  /** קידום סטופ בדולרים (נקבע ביצירה ולא משתנה): כל צעד כזה לטובה — הסטופ מתקדם צעד. בלי = אין */
  trailStep?: number;
  /** true = כל trailStep רק הודעה; הסטופ זז לכניסה רק ב-TP1 */
  trailNotify?: boolean;
  /** אחרי איזה יעד הסטופ עובר לכניסה, והחל ממנו העסקה נספרת כהצלחה (1 = TP1, 2 = TP2). חסר = 1 (עסקאות ישנות) */
  beAt?: number;
  rr: number | null;
  factors: Factor[];
  waitReasons: Msg[];
  alternative: Msg | null;
  invalidation: Msg[];
  /** Smart Trade Filter */ stf?: StfTag;
}

/** החלטת Smart Trade Filter על התחזית / העסקה */
export interface StfTag { decision: 'APPROVED' | 'WAITING' | 'REJECTED' | 'EXPIRED'; score: number; regime: string; version: string; fails: string[]; waits: string[]; recId?: string; waitedBars?: number }
export interface StoredForecast extends Forecast { id: string; /** מקור המחירים בזמן היצירה */ feed?: string; /** עסקת היום — נבחרה כי היו פחות מהמינימום היומי; waitReasons = המסננים שלא עברה */ pick?: boolean; /** צילום מצב קבוע בזמן הכניסה (נתונים, מדדים, מצב שוק, נרות) — לא משתנה */ snapshot?: any }
/** void = מקור המחירים התחלף לפני שהתחזית הסתיימה — לא נספר בסטטיסטיקה */
export interface ForecastOutcome { id: string; forecastId: string; result: 'tp' | 'sl' | 'expired' | 'void'; exitPrice: number; exitTime: number; pnlR: number;
  /** התנועה המקסימלית לטובת העסקה ונגדה ($ ו-R), ואם המחיר הלך קודם נגד */ mfe?: number | null; mae?: number | null; mfeR?: number | null; maeR?: number | null; wentAgainstFirst?: boolean;
  /** כמה יעדים הושגו (0–3), רק בעסקאות עם שלושה יעדים */ tpHits?: number;
  /** כמה שלבי קידום סטופ הושגו */ steps?: number }

export interface ProviderStatus {
  provider: 'oanda' | 'binance' | 'simulated' | 'twelvedata' | 'hybrid';
  instrument: string;
  isProxy: boolean; // true = לא XAU/USD ישירות
  simulated: boolean;
  /** null = זרם בזמן אמת; אחרת המחיר מתעדכן כל N שניות */
  pollSec: number | null;
  /** האם יש Bid/Ask אמיתיים (אחרת אין נתון מרווח) */
  quotes: boolean;
  /** ספק משולב: הפער שנמדד XAU − PAXG שבו הוזזו הנרות (null = לא רלוונטי) */
  basis: number | null;
  /** מזהה מקור המחירים — תחזיות ופוזיציות ממקור אחר לא נבדקות מולו */
  feed: string;
  /** הערה מהספק (למשל למה חזר ל-PAXG) */
  note: string | null;
  connected: boolean;
  marketOpen: boolean;
  lastTick: number | null;
  lastCandleUpdate: number | null;
  error: string | null;
}
