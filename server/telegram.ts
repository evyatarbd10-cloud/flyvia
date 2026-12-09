/* התראות טלגרם: עסקה פוטנציאלית חדשה, התוצאה שלה, סיכום שבועי, וניתוק ממקור הנתונים.
   הבוט עונה ושולח רק לצ'אטים שמופיעים ב-TELEGRAM_CHAT_ID (האתר ציבורי — בלי רשימה כזו כל אחד היה יכול להירשם). */
import type { Horizon, StoredForecast, ForecastOutcome } from '../shared/types';
import { HORIZONS } from '../shared/types';
import { HORIZON_TF } from '../shared/forecast';
import { methodOf, pnlPoints, report, type Signal } from '../shared/report';
import { config } from './config';
import type { MarketHub } from './market';
import type { SmartFilter, Halt } from './stf';
import type { Forecaster } from './forecaster';
import type { ResearchEngine } from './research/engine';
import type { ForwardTrade, StrategyRecord } from '../shared/research/types';

const H_NAME: Record<Horizon, string> = { '5m': '5 דקות', '15m': '15 דקות', '1h': 'שעה', '4h': '4 שעות', '24h': '24 שעות' };
const RM_NAME: Record<string, string> = { fvg: 'FVG', ob: 'Order Block', bos: 'BOS', choch: 'CHoCH', sweep: 'Liquidity Sweep', sr: 'תמיכה/התנגדות', rsi: 'RSI', macd: 'MACD', ema: 'מגמת EMA', atr: 'ATR', fib: 'פיבונאצ׳י', candle: 'תבנית נרות', mtf: 'אישור טווח גבוה', news: 'חדשות' };
const M_NAME: Record<string, string> = { structure: 'מבנה שוק', ema: 'EMA', htf: 'אישור טווח גבוה', rsi: 'RSI', macd: 'MACD', location: 'אזור ביקוש/היצע', pattern: 'תבנית נרות', breakout: 'פריצה' };
const RES: Record<string, string> = { tp: '✅ הגיעה ליעד', sl: '❌ נעצרה בסטופ', expired: '⏹ נסגרה' };
const DOWN_ALERT_SEC = 120;
/** מסננים שעסקת היום לא עברה — בשפה פשוטה */
const FAIL: Record<string, string> = { 'w.weak': 'הכיוון חלש', 'w.mixed': 'האינדיקטורים חלוקים', 'w.htf': 'סותרת את טווח הזמן הגבוה', 'w.overbought': 'RSI בקניית יתר', 'w.oversold': 'RSI במכירת יתר', 'w.noRoom': 'יש מכשול לפני היעד' };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f2 = (v: number | null | undefined) => v == null || !isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sgn = (v: number) => (v > 0 ? '+' : '') + f2(v);
const LRI = (s: string) => '⁦' + s + '⁩'; // מספרים עם סימן בתוך טקסט עברי

/** חלקי תאריך באזור זמן נתון */
function zoned(t: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  const offset = (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000) - Math.floor(t / 60) * 60;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, wd, offset };
}
/** ראשון 00:00 של השבוע, באזור הזמן של המשתמש */
export function weekStartTz(t: number, tz: string) {
  const z = zoned(t, tz);
  return Date.UTC(z.y, z.mo - 1, z.d - z.wd) / 1000 - z.offset;
}
const timeStr = (t: number, tz: string, withDate = false) => new Date(t * 1000).toLocaleString('he-IL', { timeZone: tz, hour: '2-digit', minute: '2-digit', ...(withDate ? { day: '2-digit', month: '2-digit' } : {}) });

const REGIME_NAME: Record<string, string> = { up: 'מגמה עולה', down: 'מגמה יורדת', range: 'דשדוש', highVol: 'תנודתיות גבוהה', lowVol: 'תנודתיות נמוכה', reversal: 'שינוי מגמה אפשרי', unclear: 'לא ברור' };
const CK_NAME: Record<string, string> = { halt: 'עצירת מסחר', data: 'נתונים', spread: 'מרווח', candle: 'נר לא סגור', news: 'חדשות', late: 'כניסה מאוחרת', counter: 'נגד המגמה', range: 'דשדוש', fakeout: 'פריצת שווא', conflict: 'סתירות', room: 'אין מקום ליעד', volatility: 'תנודתיות', rr: 'סיכוי/סיכון', cost: 'עלויות', score: 'ציון נמוך' };
const HALT_NAME: Record<string, string> = { dailyLoss: 'הגעה למגבלת ההפסד היומית', consecutive: 'רצף הפסדים', degraded: 'הידרדרות בביצועים' };

export class TelegramBot {
  username: string | null = null;
  lastError: string | null = null;
  lastErrorAt: number | null = null;
  private setError(m: string) { this.lastError = m; this.lastErrorAt = Date.now() / 1000; console.error(m); }
  lastSent: number | null = null;
  private offset = 0;
  private queue: { chat: string; text: string; tries?: number; plain?: boolean }[] = [];
  private sending = false;
  private downSince: number | null = null;
  private downAlerted = false;
  private weeklySentFor: number | null = null;
  private api: string;

  constructor(private hub: MarketHub, private forecaster: Forecaster, private research?: ResearchEngine, private stf?: SmartFilter) {
    this.api = `${config.telegram.apiBase}/bot${config.telegram.token}`;
  }

  get chats() { return config.telegram.chatIds; }
  status() {
    return { configured: !!config.telegram.token, username: this.username, chats: this.chats.length, horizons: config.telegram.horizons, lastError: this.lastError, lastErrorAt: this.lastErrorAt, lastSent: this.lastSent };
  }

  async start() {
    if (!config.telegram.token) return;
    await this.identify();
    this.pollUpdates();

    this.forecaster.on('signal', (f: StoredForecast) => { if (f.pick || this.wants(f.horizon)) this.broadcast(this.signalText(f)); });
    this.forecaster.on('outcome', (o: ForecastOutcome) => {
      if (o.result === 'void') return;
      const s = this.forecaster.signals().find(x => x.id === o.forecastId);
      if (s && (s.pick || this.wants(s.horizon))) this.broadcast(this.outcomeText(s));
    });
    // אסטרטגיה מאושרת (רק אחרי אישור ידני): כניסה ויציאה
    this.forecaster.on('tpHit', (f: StoredForecast, hits: number, stop: number) => {
      if (!(f.pick || this.wants(f.horizon)) || !f.tps) return;
      const next = f.tps[hits], proxy = this.hub.status().isProxy;
      this.broadcast([`🎯 <b>TP${hits} הושג</b> · XAUUSD ${f.direction === 'LONG' ? 'BUY' : 'SELL'} ${proxy ? '' : this.px(f.price)}${f.pick ? ' ⭐' : ''}`,
        `שליש נסגר${hits > 1 ? ' (עוד שליש)' : ''}. SL: ${proxy ? this.stopDist(f, stop) : this.px(stop)}${Math.abs(stop - f.price) < 0.05 ? ' (כניסה — הזיזו את הסטופ)' : hits < (f.beAt ?? 1) ? ` (ללא שינוי — זז לכניסה ב-TP${f.beAt})` : ''}`,
        `TP הבא: ${proxy ? this.px(Math.abs(next - f.price)) + '$ מהכניסה' : this.px(next)}`].join('\n'));
    });
    // קידום סטופ: הודעה בכל 30 פיפס לטובה
    this.forecaster.on('trail', (f: StoredForecast, steps: number, stop: number) => {
      if (!(f.pick || this.wants(f.horizon)) || !f.trailStep) return;
      const dir = f.direction === 'LONG' ? 1 : -1, proxy = this.hub.status().isProxy;
      const pips = steps * config.trail.pips, reached = f.price + dir * f.trailStep * steps;
      const lock = (stop - f.price) * dir;
      if (f.trailNotify) {
        this.broadcast([`🟢 <b>+${pips} פיפס</b> · XAUUSD ${dir === 1 ? 'BUY' : 'SELL'} ${proxy ? '' : this.px(f.price)}${f.pick ? ' ⭐' : ''}`,
          proxy ? `המחיר התקדם ${this.px(f.trailStep * steps)}$ לטובה` : `המחיר הגיע ל-${this.px(reached)}`,
          `SL: ${proxy ? this.stopDist(f, stop) : this.px(stop)} (${Math.abs(lock) < 0.05 ? 'בכניסה' : `ללא שינוי — זז רק ב-TP${f.beAt ?? 1}`})`].join('\n'));
        return;
      }
      this.broadcast([`🟢 <b>+${pips} פיפס</b> · XAUUSD ${dir === 1 ? 'BUY' : 'SELL'} ${proxy ? '' : this.px(f.price)}${f.pick ? ' ⭐' : ''}`,
        proxy ? `המחיר התקדם ${this.px(f.trailStep * steps)}$ לטובה` : `המחיר הגיע ל-${this.px(reached)}`,
        `➡️ קדמו SL ל-${proxy ? this.stopDist(f, stop) : this.px(stop)}${Math.abs(lock) < 0.05 ? ' (כניסה — בלי סיכון)' : lock > 0 ? ` (נעילת +${Math.round(lock / config.trail.pip)} פיפס)` : ''}`].join('\n'));
    });
    this.stf?.on('halt', (h: Halt) => this.broadcast(`⛔ <b>המסחר נעצר</b> — ${HALT_NAME[h.reason ?? ''] ?? h.reason}${h.p?.r != null ? ` (${LRI(sgn(h.p.r) + 'R')})` : ''}\n${h.until ? `חוזר אוטומטית ב-${timeStr(h.until, config.telegram.tz, true)}` : 'חוזר רק אחרי בדיקה ואישור ידני באתר'}. עד אז לא יישלחו עסקאות.`));
    this.stf?.on('resume', (how: string) => this.broadcast(how === 'auto' ? '▶️ <b>המסחר חזר</b> — עבר יום חדש מאז העצירה.' : '▶️ <b>המסחר חזר</b> — אושר ידנית באתר.'));
    this.research?.on('forwardTp', (st: StrategyRecord, t: ForwardTrade) => {
      if (st.status !== 'active' || !t.tps || !t.tpHits || (t.stf && t.stf.decision !== 'APPROVED')) return;
      this.broadcast(`🎯 <b>TP${t.tpHits} הושג</b> · אסטרטגיה מאושרת v${st.version}\n${t.tpHits === 1 ? 'שליש נסגר. הסטופ עובר למחיר הכניסה.' : 'עוד שליש נסגר.'}`);
    });
    this.research?.on('forwardSignal', (st: StrategyRecord, t: ForwardTrade) => { if (st.status === 'active' && (!t.stf || t.stf.decision === 'APPROVED')) this.broadcast(this.activeText(st, t)); });
    this.research?.on('forwardClose', (st: StrategyRecord, t: ForwardTrade) => {
      if (st.status === 'active' && (!t.stf || t.stf.decision === 'APPROVED')) this.broadcast(`${t.result === 'tp' ? '✅' : t.result === 'sl' ? '❌' : '⌛'} <b>אסטרטגיה מאושרת v${st.version}</b> · ${t.dir === 1 ? 'LONG' : 'SHORT'}\nתוצאה: <b>${LRI(sgn(t.r ?? 0) + 'R')}</b> (${LRI(sgn(t.pnl ?? 0) + '$')} לאונקייה, אחרי עלויות)`);
    });
    this.hub.on('feed', (feed: string) => this.broadcast(feed.includes('PAXG')
      ? '⚠️ <b>מקור המחיר עבר ל-PAXG</b> (קירוב, הפרש של כ-20$ מהזהב). בעסקאות חדשות השתמשו במרחקי ה-SL/TP ולא במחירים.'
      : '✅ <b>מחיר XAU/USD אמיתי חזר</b>.'));
    setInterval(() => { this.watchConnection(); this.maybeWeekly(); if (!this.username) this.identify(); }, 30_000);
  }

  /** שם הבוט — ננסה שוב עד שמצליח (תקלה רגעית בהפעלה לא תשאיר אותו ריק) */
  private async identify() {
    try {
      const me = await this.call('getMe');
      this.username = me.username;
      await this.call('deleteWebhook', {}); // getUpdates לא עובד כשמוגדר webhook
      this.lastError = this.chats.length ? null : 'לא הוגדר TELEGRAM_CHAT_ID — שלחו /start לבוט כדי לקבל את המספר';
    } catch (e: any) { this.setError(`טלגרם: ${e.message}`); }
  }

  private wants(h: Horizon) { return config.telegram.horizons.includes(h); }

  /* ───── טקסטים ───── */
  /** סטופ כמרחק מהכניסה (במצב PAXG, כשהמחירים לא של XAU) */
  private stopDist(f: StoredForecast, stop: number) {
    const d = (stop - f.price) * (f.direction === 'LONG' ? 1 : -1);
    return Math.abs(d) < 0.05 ? 'כניסה' : `${d > 0 ? '+' : ''}${this.px(d)}$ מהכניסה`;
  }

  /** מחיר בפורמט קצר: עד ספרה אחת אחרי הנקודה (3759 / 3759.4) */
  private px(v: number | null | undefined) { return v == null || !isFinite(v) ? '—' : String(Math.round(v * 10) / 10); }

  /** בלוק העסקה בפורמט אחיד: XAUUSD BUY NOW 3759 / SL / TP / TP / TP */
  private tradeBlock(dir: 1 | -1, price: number, sl: number, tps: number[], proxy: boolean) {
    const side = dir === 1 ? 'BUY' : 'SELL';
    if (proxy) {
      // במצב PAXG המחירים לא של XAU — שולחים מרחקים בדולרים מהכניסה
      return [`<b>XAUUSD ${side} NOW</b> (מחיר השוק אצל הברוקר)`, `SL: ${this.px(Math.abs(price - sl))}$ ${dir === 1 ? 'מתחת' : 'מעל'}`, ...tps.map(x => `TP: ${this.px(Math.abs(x - price))}$ ${dir === 1 ? 'מעל' : 'מתחת'}`)];
    }
    return [`<b>XAUUSD ${side} NOW ${this.px(price)}</b>`, `SL: ${this.px(sl)}`, ...tps.map(x => `TP: ${this.px(x)}`)];
  }

  /** השיטה שהאתר השתמש בה: המנוע, טווח הזמן, והשיטות שתמכו/התנגדו */
  private methodLines(f: StoredForecast) {
    const dir = f.direction === 'LONG' ? 1 : -1;
    const name = (x: { key: string; p?: Record<string, string | number> }) => {
      const m = methodOf(x.key); if (!m) return null;
      return m === 'structure' && x.p?.ev ? `${M_NAME[m]} (${String(x.p.ev).toUpperCase()})` : M_NAME[m];
    };
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter(Boolean) as string[])];
    const sup = uniq(f.factors.filter(x => x.score * dir >= 0.2).sort((a, b) => Math.abs(b.score * b.weight) - Math.abs(a.score * a.weight)).map(name));
    const opp = uniq(f.factors.filter(x => x.score * dir <= -0.2).map(name));
    const { tf, htf } = HORIZON_TF[f.horizon];
    return [
      `📊 <b>שיטה:</b> ${f.pick ? 'עסקת היום ⭐ — ' : ''}מנוע ניתוח v1 · ${H_NAME[f.horizon]} (נרות ${tf} + אישור ${htf}) · איכות ${f.quality}/100`,
      sup.length ? `✅ תמכו: ${sup.join(', ')}` : '',
      opp.length ? `❌ נגד: ${opp.join(', ')}` : '',
    ];
  }

  signalText(f: StoredForecast) {
    const st = this.hub.status();
    const dir = f.direction === 'LONG' ? 1 : -1;
    const fails = f.pick ? f.waitReasons.map(w => FAIL[w.key]).filter(Boolean) : [];
    const lines = [
      ...this.tradeBlock(dir, f.price, f.sl!, f.tps ?? [f.tp!], st.isProxy),
      '¶',
      ...this.methodLines(f),
      f.tps ? `<i>שליש בכל TP · אחרי TP${f.beAt ?? 1} הזיזו את הסטופ לכניסה${(f.beAt ?? 1) > 1 ? ` · עסקה שהגיעה ל-TP${f.beAt} נספרת כהצלחה` : ''}</i>` : '',
      f.trailStep && f.trailNotify ? `<i>עדכון כל ${config.trail.pips} פיפס לטובה (הודעה בלבד — הסטופ לא זז עד TP${f.beAt ?? 1})</i>` : f.trailStep ? `<i>קידום סטופ: כל ${config.trail.pips} פיפס לטובה הסטופ מתקדם — +${config.trail.pips} → כניסה, +${config.trail.pips * 2} → +${config.trail.pips}… (הודעה בכל שלב)</i>` : '',
      f.pick && fails.length ? `⚠️ לא עברה: ${fails.join(', ')} — שקלו סיכון קטן יותר` : '',
      f.stf ? `🛡 <b>Smart Filter${config.stf.mode === 'monitor' ? ' (מעקב בלבד)' : ''}:</b> ${f.stf.decision === 'APPROVED' ? 'מאושר' : f.stf.decision === 'WAITING' ? 'היה ממתין' : 'היה נפסל'} · ציון ${f.stf.score}/100 · מצב שוק: ${REGIME_NAME[f.stf.regime] ?? f.stf.regime}${f.stf.decision !== 'APPROVED' && [...f.stf.fails, ...f.stf.waits].length ? ` · ${[...f.stf.fails, ...f.stf.waits].map(x => CK_NAME[x] ?? x).join(', ')}` : ''}${f.stf.waitedBars ? ` · נכנס אחרי המתנה של ${f.stf.waitedBars} נרות` : ''}` : '',
      config.autoDemo.enabled ? '<i>נפתחה בחשבון הדמו האוטומטי (סיכון ' + config.autoDemo.riskPct + '%)</i>' : '',
      this.research?.active() ? '' : '🔬 <i>איתות מחקר — אין עדיין יתרון סטטיסטי מוכח</i>',
      this.link('#forecasts'),
    ];
    return lines.filter(l => l !== '').join('\n').replace('\n¶\n', '\n\n');
  }

  activeText(st: StrategyRecord, t: ForwardTrade) {
    return [
      ...this.tradeBlock(t.dir, t.entry, t.sl, t.tps ?? [t.tp], false),
      '¶',
      `🏅 <b>שיטה:</b> אסטרטגיה מאושרת v${st.version} · נרות ${st.def.tf}`,
      `✅ שילוב: ${st.def.methods.map(m => RM_NAME[m] ?? m).join(st.def.ordered ? ' → ' : ' + ')}`,
      `בבדיקה על נתונים חדשים: הצלחה ${st.test.winRate == null ? '—' : Math.round(st.test.winRate * 100) + '%'} (${st.test.n} עסקאות), תוחלת ${LRI(sgn(st.test.expectancy) + 'R')}`,
      t.tps ? '<i>שליש בכל TP · אחרי TP1 הסטופ עובר לכניסה</i>' : '',
      this.link('#lab'),
    ].filter(l => l !== '').join('\n').replace('\n¶\n', '\n\n');
  }

  outcomeText(s: Signal) {
    const o = s.outcome!, pts = pnlPoints(s)!;
    const mins = Math.round((o.exitTime - s.createdAt) / 60);
    return [
      `${o.tpHits ? `✅ TP${o.tpHits}${o.tpHits < 3 ? (Math.abs(o.exitPrice - s.price) < 0.01 ? ' · יתרה נסגרה בכניסה' : ' · יתרה נסגרה בסטופ מקודם') : ' — כל היעדים'}` : o.result === 'tp' && o.tpHits === 0 ? '✅ נסגרה בסטופ מקודם (ברווח)' : o.tpHits === 0 && Math.abs(o.exitPrice - s.price) < 0.01 ? '❌ נסגרה בכניסה (סטופ מקודם)' : RES[o.result]} · <b>${s.pick ? '⭐ עסקת היום · ' : ''}${s.direction} ${H_NAME[s.horizon]}</b>`,
      `תוצאה: <b>${LRI(sgn(o.pnlR) + 'R')}</b> (${LRI(sgn(pts) + '$')} לאונקייה)`,
      `כניסה ${f2(s.price)} ← יציאה ${f2(o.exitPrice)} · משך ${mins < 60 ? mins + ' דק׳' : (mins / 60).toFixed(1) + ' שע׳'}`,
    ].join('\n');
  }

  weekText(final: boolean) {
    const tz = config.telegram.tz, now = Date.now() / 1000;
    const from = weekStartTz(now, tz);
    const r = report(this.forecaster.signals(), from, from + 8 * 86400);
    const head = final ? '📊 <b>הסיכום השבועי</b>' : '📊 <b>השבוע עד עכשיו</b>';
    if (!r.total.n) return `${head}\nלא זוהו עסקאות פוטנציאליות השבוע.`;
    const t = r.total;
    const best = r.methods.filter(m => m.support.n >= 2).sort((a, b) => b.support.r - a.support.r);
    const lines = [
      head,
      `עסקאות: <b>${t.n}</b> · ✅ ${t.wins} · ❌ ${t.losses}${r.open ? ` · פתוחות ${r.open}` : ''}`,
      t.ladder.n ? `🎯 פילוח יעדים (${t.ladder.n}): סטופ ${t.ladder.sl} · סטופ מקודם ברווח ${t.ladder.trail} · TP1 בלבד ${t.ladder.tp1} · עד TP2 ${t.ladder.tp2} · עד TP3 ${t.ladder.tp3}` : '',
      t.winRate != null ? `אחוז הצלחה (רווח מתוך העסקאות שנסגרו): <b>${Math.round(t.winRate * 100)}%</b>${t.wins + t.losses < 20 ? ' (מדגם קטן)' : ''}` : '',
      `סה״כ: <b>${LRI(sgn(t.r) + 'R')}</b> (${LRI(sgn(t.pts) + '$')} לאונקייה · ${LRI(sgn(t.pts * 10) + '$')} ב-0.10 לוט)`,
      `ירידה מקסימלית: ${f2(r.maxDrawdownR)}R · רצף הפסדים: ${r.maxLossStreak}`,
      '',
      ...r.byKind.filter(k => k.n).map(k => `${k.key === 'pick' ? '⭐ עסקאות היום' : '📈 איתותים רגילים'}: ${k.n} · ✅ ${k.wins} · ❌ ${k.losses} · ${LRI(sgn(k.r) + 'R')}`),
      '',
      '<b>לפי טווח:</b>',
      ...r.byHorizon.filter(h => h.n).map(h => `• ${H_NAME[h.key]}: ${h.n} עסקאות, ${LRI(sgn(h.r) + 'R')}`),
      best.length ? `\n<b>השיטה החזקה השבוע:</b> ${M_NAME[best[0].key]} (${LRI(sgn(best[0].support.r) + 'R')} כשתמכה)` : '',
      best.length > 1 ? `<b>החלשה:</b> ${M_NAME[best[best.length - 1].key]} (${LRI(sgn(best[best.length - 1].support.r) + 'R')})` : '',
      '\n<i>לפני מרווח ועמלות.</i>',
      this.link('#weekly'),
    ];
    return lines.filter(l => l !== '').join('\n');
  }

  statusText() {
    const st = this.hub.status(), tk = this.hub.tick, tz = config.telegram.tz;
    const fc = this.forecaster.current;
    return [
      `<b>GOLD AI · מצב</b>`,
      `${esc(st.instrument)}: <b>${tk ? f2(tk.mid) : '—'}</b> (${timeStr(tk?.time ?? Date.now() / 1000, tz)})`,
      `חיבור: ${st.connected ? '✅' : '⛔'} · שוק: ${st.marketOpen ? 'פתוח' : 'סגור'}`,
      '',
      ...HORIZONS.map(h => { const f = fc[h]; return `• ${H_NAME[h]}: ${f ? (f.direction === 'WAIT' ? 'WAIT' : `<b>${f.direction}</b> (איכות ${f.quality})`) : '—'}`; }),
      this.link(''),
    ].filter(l => l !== '').join('\n');
  }

  private link(hash: string) { return config.publicUrl ? `\n🔗 ${config.publicUrl}/${hash}` : ''; }

  /* ───── שליחה ───── */
  /** מופע פסיבי (יש מופע חדש יותר) לא שולח — אחרת כל הודעה מגיעה פעמיים */
  active: () => boolean = () => true;
  broadcast(text: string) { if (!this.active()) return; for (const c of this.chats) this.send(c, text); }
  send(chat: string, text: string) { this.queue.push({ chat, text }); this.drain(); }
  private async drain() {
    if (this.sending) return;
    this.sending = true;
    while (this.queue.length) {
      const m = this.queue.shift()!;
      try {
        await this.call('sendMessage', { chat_id: m.chat, text: m.text, ...(m.plain ? {} : { parse_mode: 'HTML' }), disable_web_page_preview: true });
        this.lastSent = Date.now() / 1000;
        if (this.chats.length) this.lastError = null;
      } catch (e: any) {
        this.setError(`שליחה לטלגרם נכשלה: ${e.message}`);
        const wait = Number(/retry after (\d+)/i.exec(e.message)?.[1]);
        const tries = (m.tries ?? 0) + 1;
        if (wait) { this.queue.unshift(m); await new Promise(r => setTimeout(r, wait * 1000)); }
        // HTML שטלגרם לא הצליח לפענח — שולחים שוב כטקסט רגיל, כדי שההודעה לא תאבד
        else if (/can't parse entities/i.test(e.message) && !m.plain) this.queue.unshift({ ...m, plain: true, text: m.text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&') });
        // תקלת רשת / שרת של טלגרם — עד 5 ניסיונות עם המתנה הולכת וגדלה (לא על טוקן שגוי או צ'אט חסום)
        else if (tries < 5 && !/^(400|401|403)\b/.test(e.message) && !/הטוקן/.test(e.message)) {
          await new Promise(r => setTimeout(r, Math.min(60, 5 * 2 ** tries) * 1000));
          this.queue.unshift({ ...m, tries });
        }
      }
      await new Promise(r => setTimeout(r, 1100)); // מגבלת קצב של טלגרם
    }
    this.sending = false;
  }

  private async call(method: string, body?: object, ms = 15000): Promise<any> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      let r: Response;
      try { r = await fetch(`${this.api}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: ctl.signal }); }
      catch (e: any) { throw new Error(`${e.message}${e.cause?.code ? ` (${e.cause.code})` : ''} — תקלת רשת זמנית, ננסה שוב`); }
      const j: any = await r.json().catch(() => ({}));
      if (!j.ok) throw new Error(r.status === 401 ? 'הטוקן לא תקין (בדקו את TELEGRAM_BOT_TOKEN)' : `${r.status} ${j.description || ''}`.trim());
      // הקשר עם טלגרם תקין שוב — תקלה רגעית קודמת כבר לא רלוונטית
      if (this.lastError && this.chats.length) { this.lastError = null; this.lastErrorAt = null; }
      return j.result;
    } finally { clearTimeout(timer); }
  }

  /* ───── פקודות ───── */
  private async pollUpdates() {
    for (;;) {
      if (!this.active()) { await new Promise(r => setTimeout(r, 30000)); continue; }
      try {
        const ups = await this.call('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message'] }, 35000);
        for (const u of ups) { this.offset = u.update_id + 1; if (u.message?.text) this.onMessage(String(u.message.chat.id), u.message.text.trim()); }
      } catch (e: any) {
        if (!/abort/i.test(e.message)) { this.setError(`טלגרם: ${e.message}`); await new Promise(r => setTimeout(r, 10000)); }
      }
    }
  }

  private onMessage(chat: string, text: string) {
    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    const allowed = this.chats.includes(chat);
    if (cmd === '/start' || !allowed) {
      return this.send(chat, allowed
        ? `שלום! הבוט מחובר ✅\nתקבלו הודעה על כל עסקה פוטנציאלית (${config.telegram.horizons.map(h => H_NAME[h]).join(', ')}), על התוצאה שלה, וסיכום שבועי ביום שישי בלילה.\n\nפקודות:\n/status — מחיר ותחזיות עכשיו\n/week — השבוע עד עכשיו\n/help — עזרה`
        : `שלום! מספר הצ'אט שלכם: <code>${chat}</code>\n\nכדי לקבל התראות, הוסיפו ב-Railway ← Variables:\n<code>TELEGRAM_CHAT_ID=${chat}</code>`);
    }
    if (cmd === '/status' || cmd === '/signals') return this.send(chat, this.statusText());
    if (cmd === '/week') return this.send(chat, this.weekText(false));
    return this.send(chat, 'פקודות:\n/status — מחיר ותחזיות עכשיו\n/week — השבוע עד עכשיו');
  }

  /* ───── ניטור ───── */
  private watchConnection() {
    const st = this.hub.status(), now = Date.now() / 1000;
    if (st.connected) {
      if (this.downAlerted) this.broadcast('✅ <b>החיבור למקור הנתונים חזר.</b> התחזיות ממשיכות.');
      this.downSince = null; this.downAlerted = false;
    } else {
      this.downSince ??= now;
      if (!this.downAlerted && now - this.downSince >= DOWN_ALERT_SEC) {
        this.downAlerted = true;
        this.broadcast(`⛔ <b>אין חיבור למקור הנתונים</b> כבר ${Math.round((now - this.downSince) / 60)} דקות. לא נוצרות תחזיות חדשות עד שהחיבור יחזור.${st.error ? `\n<code>${esc(st.error.slice(0, 200))}</code>` : ''}`);
      }
    }
  }

  /** הסיכום השבועי: שישי אחרי סגירת שוק הזהב (22:10–22:40 UTC) */
  private maybeWeekly() {
    const now = Date.now() / 1000, d = new Date(now * 1000);
    if (!(d.getUTCDay() === 5 && d.getUTCHours() === 22 && d.getUTCMinutes() >= 10 && d.getUTCMinutes() <= 40)) return;
    const wk = weekStartTz(now, config.telegram.tz);
    if (this.weeklySentFor === wk) return;
    this.weeklySentFor = wk;
    this.broadcast(this.weekText(true));
  }

  /** הודעת בדיקה מהאתר */
  async test() {
    if (!this.chats.length) throw new Error('no-chats');
    this.broadcast(`🧪 <b>הודעת בדיקה מ-GOLD AI</b>\nההתראות מחוברות ועובדות.\n\n${this.statusText()}`);
  }
}
