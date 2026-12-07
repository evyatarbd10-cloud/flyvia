/* GOLD AI — עברית / English. המנוע מחזיר מפתחות + פרמטרים, והתרגום נעשה כאן. */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Msg } from '../shared/types';

type Dict = Record<string, string>;

const he: Dict = {
  'app.tagline': 'ניתוח זהב חכם',
  'nav.weekly': 'סיכום שבועי',
  'wk.title': 'סיכום שבועי', 'wk.inProgress': 'שבוע בתהליך — מתעדכן אוטומטית', 'wk.done': 'שבוע שהסתיים', 'wk.prev': 'שבוע קודם', 'wk.next': 'שבוע הבא', 'wk.thisWeek': 'השבוע',
  'wk.none': 'לא זוהו עסקאות פוטנציאליות (LONG/SHORT) בשבוע הזה.', 'wk.noneWhy': 'המערכת מציעה עסקה רק כשהאינדיקטורים מסכימים מספיק; אחרת היא ממליצה WAIT. איתותים נשמרים רק מאז שהאחסון הקבוע חובר.',
  'wk.sentence': 'השבוע המערכת זיהתה {n} עסקאות פוטנציאליות: {w} הגיעו ליעד (רווח), {l} נעצרו בסטופ (הפסד), {e} פקעו בלי להגיע לאף אחד מהם, ו-{o} עדיין פתוחות.', 'wk.sentence2': 'סך התוצאה:', 'wk.perOz': 'לאונקייה',
  'wk.lotExample': 'לדוגמה, אם הייתם נכנסים לכל עסקה ב-0.10 לוט: {v} (לפני מרווח ועמלות).',
  'wk.disclaimer': 'אחוז הצלחה = כמה הגיעו ליעד מתוך אלה שהגיעו ליעד או לסטופ; עסקאות שפקעו נכללות בסכום ה-R. R = יחידת סיכון: ‎+1R‏ פירושו רווח בגודל המרחק לסטופ. התוצאות מחושבות מכניסה במחיר האיתות, בלי מרווח, עמלות והחלקה — בפועל הן יהיו מעט חלשות יותר. כל איתות נספר פעם אחת: איתות חדש באותו טווח נספר רק אחרי שהקודם הסתיים.',
  'wk.signals': 'עסקאות', 'wk.wins': 'ברווח (יעד)', 'wk.losses': 'בהפסד (סטופ)', 'wk.expired': 'פקעו', 'wk.open': 'פתוחות', 'wk.small': 'מדגם קטן', 'wk.totalR': 'סה״כ', 'wk.maxDD': 'ירידה מקס׳ {v}R', 'wk.lossStreak': 'רצף הפסדים מקס׳: {n}',
  'wk.curve': 'תוצאה מצטברת לאורך השבוע (R)', 'wk.methods': 'אילו שיטות עבדו השבוע', 'wk.methodsNote': 'לכל שיטה: איך הסתיימו עסקאות שהשיטה תמכה בכיוון שלהן, לעומת עסקאות שהיא הצביעה נגדן. שיטה טובה — תוצאה חיובית כשהיא תומכת ושלילית כשהיא מתנגדת. במדגם קטן זה אינדיקציה בלבד.',
  'wk.method': 'שיטה', 'wk.supported': 'כשתמכה', 'wk.against': 'כשהתנגדה', 'wk.byHorizon': 'לפי טווח זמן', 'wk.byDayDir': 'לפי כיוון ויום', 'wk.best': 'העסקה הטובה ביותר', 'wk.worst': 'העסקה הגרועה ביותר',
  'wk.all': 'כל העסקאות הפוטנציאליות', 'wk.duration': 'משך', 'wk.min': '{n} דק׳', 'wk.hours': '{n} שע׳', 'wk.supportedBy': 'שיטות שתמכו', 'wk.clickRow': 'לחיצה על שורה מציגה את השיטות שתמכו בעסקה.',
  'wk.cardTitle': 'השבוע עד עכשיו', 'wk.cardReady': 'הסיכום השבועי מוכן', 'wk.cardOpen': 'לסיכום המלא',
  'm.structure': 'מבנה שוק (BOS/CHoCH)', 'm.ema': 'ממוצעים נעים (EMA 20/50/200)', 'm.htf': 'אישור מטווח זמן גבוה', 'm.rsi': 'RSI', 'm.macd': 'MACD', 'm.location': 'אזורי ביקוש/היצע (FVG, OB, תמיכה/התנגדות)', 'm.pattern': 'תבניות נרות', 'm.breakout': 'פריצות ופריצות שווא',
  'nav.dashboard': 'לוח בקרה', 'nav.analysis': 'ניתוח טכני', 'nav.forecasts': 'תחזיות', 'nav.demo': 'חשבון דמו', 'nav.journal': 'יומן מסחר',
  'nav.risk': 'ניהול סיכונים', 'nav.news': 'חדשות ואירועים', 'nav.chat': 'אנליסט AI', 'nav.backtest': 'בדיקת אסטרטגיות', 'nav.alerts': 'התראות', 'nav.system': 'מערכת ומקורות',
  'nav.soon': 'בשלב הבא', 'nav.lang': 'English',
  'conn.live': 'חי', 'conn.down': 'מנותק', 'conn.closed': 'שוק סגור', 'conn.server': 'אין חיבור לשרת',
  'banner.simulated': 'נתונים מדומים — לא מחירים אמיתיים. מצב פיתוח בלבד (DATA_PROVIDER=simulated).',
  'banner.proxy': 'מחיר חלופי: PAXG/USDT (מטבע מגובה בזהב) מ-Binance — קרוב ל-XAU/USD אבל לא זהה. המחירים המוחלטים באתר מוזזים מהמחיר אצל הברוקר — בתחזיות מוצגים מרחקים (בדולרים) מנקודת הכניסה.',
  'banner.down': 'אין חיבור למקור הנתונים — יצירת איתותים ועסקאות דמו מושהית עד לחידוש החיבור.',
  'banner.closed': 'שוק הזהב סגור כרגע — אין איתותים חדשים עד הפתיחה.',
  'banner.server': 'אין חיבור לשרת GOLD AI — מנסה להתחבר מחדש…',
  'banner.storageError': 'בעיה בחיבור למסד הנתונים — עסקאות ותחזיות חדשות עלולות לא להישמר',
  'banner.hybrid': 'מחיר חי: XAU/USD אמיתי (Swissquote). הנרות ההיסטוריים הם PAXG מוזזים לפי הפער שנמדד ({b}$) — קירוב טוב לצורה, ייתכנו סטיות קטנות ברמות של נרות ישנים.',
  'banner.polling': 'המחיר מתעדכן כל {n} שניות (לא בזמן אמת). תחזיות 5 ו-15 דקות פחות אמינות במצב זה; בחשבון הדמו SL/TP נבדקים גם מול הגבוה/נמוך של כל נר דקה.',
  'banner.storage': 'מסד הנתונים לא מוגדר: היסטוריית התחזיות ועסקאות הדמו נשמרות זמנית ויימחקו בפריסה הבאה. הגדירו Supabase כדי לשמור לצמיתות.',
  'price.change': 'שינוי יומי', 'price.noQuotes': 'לא זמין מהספק', 'price.high': 'גבוה היום', 'price.low': 'נמוך היום', 'price.spread': 'מרווח', 'price.updated': 'עודכן', 'price.source': 'מקור',
  'state.bullish': 'שורי', 'state.bearish': 'דובי', 'state.range': 'דשדוש', 'state.title': 'מצב השוק',
  'tf.1m': '1 דק׳', 'tf.5m': '5 דק׳', 'tf.15m': '15 דק׳', 'tf.30m': '30 דק׳', 'tf.1h': 'שעה', 'tf.4h': '4 שעות', 'tf.1d': 'יום',
  'h.5m': '5 דקות', 'h.15m': '15 דקות', 'h.1h': 'שעה', 'h.4h': '4 שעות', 'h.24h': '24 שעות',
  'layer.ema': 'EMA', 'layer.sr': 'תמיכה/התנגדות', 'layer.fvg': 'FVG', 'layer.ob': 'Order Blocks', 'layer.structure': 'BOS/CHoCH', 'layer.liquidity': 'נזילות', 'layer.fib': 'פיבונאצ׳י', 'layer.patterns': 'תבניות', 'layer.swings': 'שיאים/שפלים',
  'ind.title': 'אינדיקטורים', 'ind.rsi': 'RSI (14)', 'ind.macd': 'MACD היסטוגרמה', 'ind.atr': 'ATR (14)', 'ind.ema20': 'EMA 20', 'ind.ema50': 'EMA 50', 'ind.ema200': 'EMA 200',
  'dash.forecasts': 'תחזיות לפי טווח', 'dash.levels': 'רמות מפתח', 'dash.allForecasts': 'לכל הפרטים ←', 'dash.analysisAt': 'ניתוח על נרות סגורים · נר אחרון',
  'lvl.resistance': 'התנגדות', 'lvl.support': 'תמיכה', 'lvl.touches': '{n} נגיעות',
  'dir.LONG': 'LONG', 'dir.SHORT': 'SHORT', 'dir.WAIT': 'WAIT',
  'pick.title': 'עסקת היום', 'pick.short': 'עסקאות היום', 'pick.failed': 'מסננים שלא עברה', 'pick.risk': 'בטחון נמוך מאיתות רגיל — מומלץ סיכון קטן יותר.', 'pick.allPassed': '✓ עברה את כל המסננים', 'pick.why': 'נבחרה אוטומטית כי היו היום פחות איתותים מהמינימום היומי. המועמד עם הכי מעט סתירות; נמדדת בנפרד.', 'wk.kind.signal': '📈 איתותים רגילים', 'wk.kind.pick': '⭐ עסקאות היום',
  'tg.title': 'התראות טלגרם', 'tg.needToken': 'השרת לא מזהה TELEGRAM_BOT_TOKEN — שלב 2 למטה (וודאו שבוצע Deploy)', 'tg.needChat': 'הטוקן תקין ✓ — חסר TELEGRAM_CHAT_ID (שלבים 3–4)', 'tg.what': 'הודעה לטלפון על כל עסקה פוטנציאלית ועל עסקאות היום (⭐), על התוצאה שלה (יעד/סטופ/פקיעה), סיכום שבועי ביום שישי בלילה, והתראה כשמקור הנתונים מתנתק. חינם.', 'tg.active': 'פעיל', 'tg.partial': 'חסר מספר צ׳אט', 'tg.bot': 'הבוט', 'tg.chats': 'צ׳אטים מחוברים', 'tg.horizons': 'טווחים שנשלחים', 'tg.lastSent': 'הודעה אחרונה', 'tg.test': 'שלח הודעת בדיקה', 'tg.sent': 'נשלח — בדקו בטלגרם', 'tg.notConfigured': 'טלגרם לא מוגדר בשרת', 'tg.wait': 'אפשר לשלוח בדיקה פעם בדקה', 'tg.noChats': 'אין צ׳אט מחובר — הגדירו TELEGRAM_CHAT_ID',
  'tg.s1': 'בטלגרם: חפשו ‎@BotFather‎, שלחו ‎/newbot‎ ובחרו שם. תקבלו טוקן.', 'tg.s2': 'ב-Railway ← Variables: הוסיפו TELEGRAM_BOT_TOKEN עם הטוקן (לא לשלוח אותו בצ׳אט או בצילום מסך).', 'tg.s3': 'אחרי שהשרת עלה מחדש, פתחו את הבוט ושלחו ‎/start‎ — הוא יענה עם מספר הצ׳אט שלכם.', 'tg.s4': 'הוסיפו ב-Railway משתנה TELEGRAM_CHAT_ID עם המספר הזה.', 'tg.s5': 'חזרו לכאן ולחצו "שלח הודעת בדיקה".',
  'fc.agreement': 'הסכמה בין האינדיקטורים', 'fc.agreementNote': 'אין עסקה כרגע — המספר מראה רק כמה האינדיקטורים מסכימים ביניהם, לא איכות של עסקה.', 'fc.lean': 'נטייה', 'fc.leanNone': 'ניטרלי', 'fc.trg.title': 'מה צריך לקרות כדי שיופיע איתות', 'fc.trg.above': 'נר {tf} שייסגר מעל {lvl} יסיר את המכשול — ואז {dir} ייבחן מחדש', 'fc.trg.below': 'נר {tf} שייסגר מתחת ל-{lvl} יסיר את המכשול — ואז {dir} ייבחן מחדש', 'fc.trg.htf': 'טווח הזמן המאשר ({htf}) צריך להתיישר עם {dir}', 'fc.trg.rsi': 'המתנה לתיקון — RSI צריך לחזור מהקצה לפני כניסה ל-{dir}', 'fc.trg.score': 'ציון משולב של 0.30 לפחות ואיכות 60+ (כרגע {s} ו-{q})', 'fc.trg.note': 'תנאי הכרחי, לא הבטחה — המערכת בודקת שוב בכל סגירת נר.',
  'fc.entry': 'אזור כניסה', 'fc.sl': 'Stop Loss', 'fc.tp': 'Take Profit', 'fc.rr': 'סיכון/סיכוי', 'fc.quality': 'איכות האיתות', 'fc.qualityNote': 'מדד התאמה בין האינדיקטורים (0–100) — לא הסתברות להצלחה.',
  'fc.prob': 'הסתברות להצלחה', 'fc.probNone': 'לא מוצגת — המודל טרם עבר כיול סטטיסטי. אחוז ההצלחה בפועל נמדד למטה מתחזיות אמיתיות.',
  'fc.why': 'למה?', 'fc.alt': 'תרחיש חלופי', 'fc.invalid': 'מה מבטל את התחזית', 'fc.waitWhy': 'למה WAIT', 'fc.basedOn': 'מבוסס על נרות {tf} + אישור {htf}', 'fc.dataTime': 'נתונים מ-',
  'fc.perf': 'ביצועים בפועל של התחזיות', 'fc.perfNote': 'כל תחזית LONG/SHORT נשמרת ולא ניתנת לשינוי. התוצאה נבדקת לפי נרות דקה: יעד, סטופ, או פקיעה אחרי 6 נרות. אחוזים מוצגים כאמינים רק מ-30 תחזיות שהסתיימו.',
  'fc.total': 'תחזיות', 'fc.resolved': 'הסתיימו', 'fc.win': 'הצלחה', 'fc.avgR': 'ממוצע R', 'fc.few': '(מעט נתונים)', 'fc.history': 'היסטוריית תחזיות', 'fc.noHistory': 'עדיין אין תחזיות LONG/SHORT שנשמרו.',
  'fc.res.tp': 'יעד ✓', 'fc.res.sl': 'סטופ ✗', 'fc.res.expired': 'פקעה', 'fc.res.open': 'פתוחה', 'fc.useInDemo': 'לפתוח עסקת דמו לפי התחזית', 'fc.atMarket': 'במחיר השוק', 'fc.distBelow': '{d}$ מתחת לכניסה', 'fc.distAbove': '{d}$ מעל הכניסה', 'fc.res.void': 'בוטלה — מקור המחיר התחלף',
  'fc.proxyNote': 'המחיר באתר כרגע הוא PAXG ולא XAU/USD, ולכן המחירים המוחלטים לא מתאימים לברוקר. היכנסו במחיר השוק אצל הברוקר והציבו SL/TP לפי המרחקים בדולרים.',
  'f.structure.+': 'מבנה שוק עולה — {ev} אחרון שבר שיא ב-{lvl} (לפני {ago} נרות)', 'f.structure.-': 'מבנה שוק יורד — {ev} אחרון שבר שפל ב-{lvl} (לפני {ago} נרות)', 'f.structure.0': 'אין עדיין מבנה שוק ברור',
  'f.ema.+': 'המחיר מעל {up} מתוך {all} ממוצעים נעים (20/50/200)', 'f.ema.-': 'המחיר מעל {up} בלבד מתוך {all} ממוצעים נעים', 'f.ema.0': 'המחיר מעורב סביב הממוצעים הנעים ({up}/{all})',
  'f.htf.+': 'טווח הזמן המאשר ({tf}) שורי', 'f.htf.-': 'טווח הזמן המאשר ({tf}) דובי', 'f.htf.0': 'טווח הזמן המאשר ({tf}) בדשדוש',
  'f.rsi.+': 'RSI {v} — מומנטום חיובי', 'f.rsi.-': 'RSI {v} — מומנטום שלילי', 'f.rsi.0': 'RSI {v} — ניטרלי',
  'f.rsiOB': 'RSI {v} — קניית יתר, סיכון לתיקון', 'f.rsiOS': 'RSI {v} — מכירת יתר, סיכוי לתיקון למעלה',
  'f.macd.+': 'MACD חיובי ({h}) — תנופה עולה', 'f.macd.-': 'MACD שלילי ({h}) — תנופה יורדת', 'f.macd.0': 'MACD ניטרלי',
  'f.locDemand': 'המחיר באזור ביקוש/תמיכה (FVG, Order Block או רמת תמיכה)', 'f.locSupply': 'המחיר באזור היצע/התנגדות', 'f.locBoth': 'המחיר בין תמיכה להתנגדות צמודות — אין יתרון מיקום', 'f.locMid': 'המחיר לא ליד אזור משמעותי',
  'f.pattern.+': 'תבנית נרות שורית: {name}', 'f.pattern.-': 'תבנית נרות דובית: {name}', 'f.noPattern': 'אין תבנית נרות משמעותית בנרות האחרונים',
  'f.breakout.+': 'פריצה כלפי מעלה של רמה {lvl}', 'f.breakout.-': 'שבירה כלפי מטה של רמה {lvl}', 'f.falseBreak.+': 'פריצת שווא אפשרית מתחת ל-{lvl} (מלכודת מוכרים)', 'f.falseBreak.-': 'פריצת שווא אפשרית מעל {lvl} (מלכודת קונים)', 'f.noBreak': 'אין פריצה בנרות האחרונים',
  'w.weak': 'ציון משולב חלש ({s}) — אין כיוון מובהק', 'w.mixed': 'האינדיקטורים חלוקים (איכות {q}/100)', 'w.htf': 'סתירה מול טווח הזמן המאשר ({tf})', 'w.overbought': 'RSI {v} — קניית יתר, לא נכנסים לונג במרדף', 'w.oversold': 'RSI {v} — מכירת יתר, לא נכנסים שורט במרדף',
  'w.noRoom': 'מכשול קרוב מדי ב-{lvl} — אין מספיק מרחק ליעד ביחס לסיכון', 'w.disconnected': 'אין חיבור למקור הנתונים — האיתותים מושהים', 'w.closed': 'השוק סגור', 'w.noData': 'אין מספיק נתונים היסטוריים לטווח הזה',
  'alt.long': 'אם נר ייסגר מתחת ל-{lvl}, התרחיש מתבטל והמחיר עלול להמשיך לתמיכה הבאה ({to}).', 'alt.short': 'אם נר ייסגר מעל {lvl}, התרחיש מתבטל והמחיר עלול להמשיך להתנגדות הבאה ({to}).',
  'alt.wait': 'כניסה תיחשב רק אחרי פריצה וסגירה מעל {up} (לונג) או שבירה וסגירה מתחת ל-{down} (שורט).',
  'inv.close': 'סגירת נר {tf} מעבר ל-{lvl}', 'inv.chochDown': 'שינוי אופי (CHoCH) דובי בגרף {tf}', 'inv.chochUp': 'שינוי אופי (CHoCH) שורי בגרף {tf}', 'inv.htf': 'היפוך מגמה בטווח המאשר ({tf})', 'inv.time': 'לא הגיע ליעד תוך {bars} נרות {tf}',
  'st.priceAboveE50': 'המחיר מעל EMA 50', 'st.priceBelowE50': 'המחיר מתחת ל-EMA 50', 'st.e50AboveE200': 'EMA 50 מעל EMA 200', 'st.e50BelowE200': 'EMA 50 מתחת ל-EMA 200',
  'st.structUp': 'מבנה שוק: שיאים ושפלים עולים', 'st.structDown': 'מבנה שוק: שיאים ושפלים יורדים', 'st.slopeUp': 'שיפוע EMA 20 חיובי ({v} ATR)', 'st.slopeDown': 'שיפוע EMA 20 שלילי ({v} ATR)', 'st.slopeFlat': 'שיפוע EMA 20 שטוח ({v} ATR)',
  'pat.bullish_engulfing': 'בולע שורי', 'pat.bearish_engulfing': 'בולע דובי', 'pat.hammer': 'פטיש', 'pat.hanging_man': 'איש תלוי', 'pat.shooting_star': 'כוכב נופל', 'pat.inverted_hammer': 'פטיש הפוך', 'pat.doji': 'דוג׳י', 'pat.inside_bar': 'נר פנימי', 'pat.morning_star': 'כוכב בוקר', 'pat.evening_star': 'כוכב ערב',
  'patx.bullish_engulfing': 'נר עולה שגופו בולע את הנר היורד הקודם — קונים השתלטו.', 'patx.bearish_engulfing': 'נר יורד שגופו בולע את הנר העולה הקודם — מוכרים השתלטו.',
  'patx.hammer': 'צל תחתון ארוך אחרי ירידה — דחייה של מחירים נמוכים.', 'patx.hanging_man': 'צל תחתון ארוך אחרי עלייה — אזהרה על חולשה.', 'patx.shooting_star': 'צל עליון ארוך אחרי עלייה — דחייה של מחירים גבוהים.',
  'patx.inverted_hammer': 'צל עליון ארוך אחרי ירידה — ניסיון של קונים.', 'patx.doji': 'פתיחה וסגירה כמעט זהות — חוסר החלטיות.', 'patx.inside_bar': 'נר בתוך טווח הנר הקודם — התכווצות לפני תנועה.',
  'patx.morning_star': 'שלושה נרות: ירידה, היסוס ועלייה חזקה — היפוך שורי.', 'patx.evening_star': 'שלושה נרות: עלייה, היסוס וירידה חזקה — היפוך דובי.',
  'an.structure': 'מבנה שוק', 'an.zones': 'אזורים', 'an.levels': 'תמיכה והתנגדות', 'an.fib': 'פיבונאצ׳י', 'an.patterns': 'תבניות נרות', 'an.breakouts': 'פריצות', 'an.state': 'מצב השוק — למה?', 'an.none': 'לא זוהה',
  'an.bos': 'BOS — שבירת מבנה: נר נסגר מעבר לשיא/שפל קודם בכיוון המגמה. המגמה נמשכת.', 'an.choch': 'CHoCH — שינוי אופי: שבירת מבנה נגד המגמה הקודמת. סימן ראשון להיפוך.',
  'an.fvg.1': 'FVG שורי — פער מחיר שנוצר בתנועה חדה למעלה. המחיר נוטה לחזור "למלא" אותו, והוא משמש לעיתים תמיכה.', 'an.fvg.-1': 'FVG דובי — פער מחיר שנוצר בתנועה חדה למטה. משמש לעיתים התנגדות כשהמחיר חוזר אליו.',
  'an.ob.1': 'Order Block שורי — הנר היורד האחרון לפני תנועה ששברה מבנה למעלה. אזור שבו נכנסו כנראה קונים גדולים.', 'an.ob.-1': 'Order Block דובי — הנר העולה האחרון לפני תנועה ששברה מבנה למטה. אזור היצע אפשרי.',
  'an.liq.EQH': 'שיאים שווים — מעליהם יושבים סטופים של מוכרים (נזילות). המחיר נמשך לעיתים לאסוף אותם.', 'an.liq.EQL': 'שפלים שווים — מתחתיהם יושבים סטופים של קונים (נזילות).',
  'an.liq.PDH': 'השיא של היום הקודם — רמת נזילות שסוחרים רבים מסתכלים עליה.', 'an.liq.PDL': 'השפל של היום הקודם — רמת נזילות שסוחרים רבים מסתכלים עליה.',
  'an.state.fresh': 'טרי', 'an.state.mitigated': 'נבדק חלקית', 'an.state.swept': 'נאסף', 'an.bo.breakout': 'פריצה', 'an.bo.false': 'פריצת שווא אפשרית',
  'an.fibx': 'רמות תיקון של התנועה האחרונה ({from} → {to}). 0.5 ו-0.618 הן הרמות שסוחרים מסתכלים עליהן הכי הרבה.',
  'demo.title': 'חשבון דמו', 'demo.virtual': 'כסף וירטואלי בלבד — אין חיבור לכסף אמיתי', 'demo.balance': 'יתרה', 'demo.equity': 'שווי (Equity)', 'demo.floating': 'רווח/הפסד פתוח', 'demo.todayPnl': 'רווח/הפסד היום', 'demo.tradesToday': 'עסקאות היום',
  'demo.ticket': 'פקודה חדשה', 'demo.buy': 'קנייה', 'demo.sell': 'מכירה', 'demo.lots': 'לוטים', 'demo.sl': 'Stop Loss (מחיר)', 'demo.tp': 'Take Profit (מחיר, לא חובה)', 'demo.reason': 'סיבת הכניסה', 'demo.horizon': 'תחזית תומכת',
  'demo.none': 'ללא', 'demo.fromForecast': 'מילוי לפי התחזית', 'demo.sizeByRisk': 'חישוב לוטים לפי סיכון', 'demo.riskPreview': 'סיכון בעסקה: {usd} ({pct}% מהשווי) · מקסימום מותר {max}%', 'demo.submit': 'שליחת פקודה',
  'demo.positions': 'פוזיציות פתוחות', 'demo.noPositions': 'אין פוזיציות פתוחות', 'demo.close': 'סגירה', 'demo.rejected': 'פקודות שנחסמו', 'demo.settings': 'מגבלות סיכון', 'demo.save': 'שמירה', 'demo.reset': 'איפוס החשבון',
  'demo.resetConfirm': 'לפתוח חשבון דמו חדש עם $10,000? החשבון הנוכחי וההיסטוריה שלו יישמרו ביומן אבל לא יהיו פעילים.', 'demo.saved': 'נשמר', 'demo.opened': 'העסקה נפתחה', 'demo.closed': 'העסקה נסגרה',
  'demo.side': 'כיוון', 'demo.entry': 'כניסה', 'demo.exit': 'יציאה', 'demo.pnl': 'רווח/הפסד', 'demo.time': 'זמן', 'demo.limitsHit': 'הגעתם למגבלה היומית — פקודות חדשות חסומות עד מחר.',
  'set.maxRiskPct': 'סיכון מקסימלי לעסקה (%)', 'set.dailyLossPct': 'מגבלת הפסד יומית (%)', 'set.maxTradesPerDay': 'מקסימום עסקאות ביום', 'set.commissionPerLot': 'עמלה ללוט ($)', 'set.slippage': 'החלקת מחיר ($)', 'set.contractSize': 'גודל חוזה (אונקיות ללוט)',
  'e.noLivePrice': 'אין מחיר חי ועדכני — לא ניתן לפתוח או לסגור עסקה', 'e.badSide': 'כיוון לא תקין', 'e.badLots': 'כמות לוטים לא תקינה (0.01–50)', 'e.badSl': 'Stop Loss חייב להיות מתחת למחיר בקנייה / מעליו במכירה',
  'e.badTp': 'Take Profit חייב להיות מעל המחיר בקנייה / מתחתיו במכירה', 'e.dailyLoss': 'נחסם: הגעתם למגבלת ההפסד היומית ({pct}%)', 'e.maxTrades': 'נחסם: הגעתם למקסימום {n} עסקאות ביום',
  'e.riskTooHigh': 'נחסם: הסיכון בעסקה ({risk}$) גבוה מהמותר ({max}$). הקטינו לוטים או קרבו את הסטופ.', 'e.notFound': 'הפוזיציה לא נמצאה', 'e.network': 'שגיאת תקשורת עם השרת',
  'cr.sl': 'סטופ', 'cr.tp': 'יעד', 'cr.manual': 'ידני', 'cr.feed': 'בוטלה — מקור המחיר התחלף',
  'j.title': 'יומן מסחר', 'j.trades': 'עסקאות', 'j.daily': 'יומי', 'j.weekly': 'שבועי', 'j.monthly': 'חודשי', 'j.period': 'תקופה', 'j.wins': 'מוצלחות', 'j.winRate': 'אחוז הצלחה', 'j.noTrades': 'עדיין אין עסקאות סגורות.', 'j.supporting': 'אינדיקטורים תומכים', 'j.result': 'תוצאה', 'j.immutable': 'הרשומות נשמרות כאירועים שלא ניתנים לעריכה או מחיקה.',
  'risk.title': 'מחשבון ניהול סיכונים', 'risk.account': 'גודל חשבון ($)', 'risk.pct': 'סיכון לעסקה (%)', 'risk.slDist': 'מרחק Stop Loss ($ לאונקיה)', 'risk.rr': 'יחס סיכון/סיכוי (1:X)', 'risk.contract': 'גודל חוזה (אונקיות ללוט)', 'risk.step': 'צעד לוט',
  'risk.commission': 'עמלה ללוט ($)', 'risk.lots': 'גודל פוזיציה', 'risk.loss': 'הפסד אם הסטופ נפגע', 'risk.profit': 'רווח אם היעד נפגע', 'risk.tooSmall': 'הפוזיציה קטנה מהמינימום (0.01 לוט) — הגדילו סיכון או קרבו את הסטופ.',
  'risk.note': 'אצל רוב הברוקרים לוט אחד של XAU/USD הוא 100 אונקיות, כך שכל תנועה של $1 שווה $100 ללוט. בדקו את המפרט אצל הברוקר שלכם.', 'risk.useDemo': 'מהחשבון הדמו', 'risk.limits': 'מגבלות יומיות בחשבון הדמו',
  'risk.atrHint': 'ATR נוכחי ({tf}): {v}$ — סטופ של 1–2 ATR נפוץ במסחר יומי', 'risk.useAtr': 'השתמש ב-1.5×ATR',
  'sys.title': 'מערכת ומקורות נתונים', 'sys.market': 'מקור נתוני השוק', 'sys.provider': 'ספק', 'sys.instrument': 'נכס', 'sys.connected': 'חיבור', 'sys.marketOpen': 'שוק', 'sys.lastTick': 'מחיר אחרון', 'sys.lastCandle': 'עדכון נרות אחרון', 'sys.error': 'שגיאה',
  'sys.storageError': 'שגיאת אחסון', 'sys.basis': 'פער נמדד XAU − PAXG', 'sys.note': 'הערה', 'sys.updates': 'קצב עדכון', 'sys.everyN': 'כל {n} שניות (משיכה)', 'sys.stream': 'זרם בזמן אמת', 'sys.yes': 'כן', 'sys.no': 'לא', 'sys.open': 'פתוח', 'sys.closed': 'סגור', 'sys.services': 'שירותים חיצוניים', 'sys.configured': 'מוגדר', 'sys.notConfigured': 'לא מוגדר', 'sys.requires': 'דורש', 'sys.paid': 'בתשלום / מנוי', 'sys.free': 'חינמי',
  'sys.phase': 'שלב', 'sys.storage': 'אחסון', 'sys.persistent': 'קבוע (Supabase)', 'sys.ephemeral': 'זמני — נמחק בפריסה מחדש', 'sys.howto': 'איך מחברים', 'sys.howtoText': 'מגדירים משתני סביבה בשרת (ב-Railway: השירות ← Variables). המפתחות נשמרים רק בשרת ולא נשלחים לדפדפן. רשימה מלאה בקובץ .env.example.',
  'svc.oanda': 'OANDA — מחיר XAU/USD אמיתי בזמן אמת (חשבון דמו חינמי)', 'svc.twelvedata': 'Twelve Data — מחיר XAU/USD אמיתי (תוכנית חינמית: עדכון כל ~2 דקות; זמן אמת במנוי)', 'svc.swissquote': 'Swissquote — ציטוט XAU/USD חי (ציבורי, ללא מפתח, לא רשמי)', 'svc.binance': 'Binance — נרות PAXG/USDT (ללא מפתח)', 'svc.supabase': 'Supabase — מסד נתונים קבוע', 'svc.openai': 'OpenAI — הסברים וצ׳אט אנליסט', 'svc.news': 'API חדשות ולוח אירועים כלכלי', 'svc.telegram': 'טלגרם — התראות לטלפון', 'svc.mt5': 'MetaTrader 5 — חשבון דמו',
  'soon.title': 'בבנייה — שלב הבא', 'soon.text': 'הפיצ׳ר הזה מתוכנן לשלב הבא. כדי לא להציג נתונים מומצאים, הוא לא זמין עד שיחובר למקור נתונים אמיתי.', 'soon.needs': 'יידרש:',
  'soon.news': 'API חדשות ולוח אירועים כלכלי (בתשלום ברוב הספקים)', 'soon.chat': 'מפתח OpenAI API. הצ׳אט יענה רק לפי נתוני השוק והניתוח שבמערכת, עם זמן עדכון.', 'soon.backtest': 'מנוע בדיקה עם מרווחים, עמלות, החלקה ובדיקה מחוץ למדגם', 'soon.alerts': 'בוט טלגרם / שירות מייל',
  'common.loading': 'טוען…', 'common.resetForm': 'איפוס לערכי ברירת מחדל', 'common.noData': 'אין נתונים', 'common.ago': 'לפני {n}', 'common.sec': 'שנ׳', 'common.min': 'דק׳', 'common.disclaimer': 'GOLD AI הוא כלי ניתוח ולימוד ואינו ייעוץ השקעות. מסחר בזהב, ובמיוחד במינוף, כרוך בסיכון גבוה.',
};

const en: Dict = {
  'app.tagline': 'Smart gold analysis',
  'nav.weekly': 'Weekly summary',
  'wk.title': 'Weekly summary', 'wk.inProgress': 'Week in progress — updates automatically', 'wk.done': 'Completed week', 'wk.prev': 'Previous week', 'wk.next': 'Next week', 'wk.thisWeek': 'This week',
  'wk.none': 'No potential trades (LONG/SHORT) were identified this week.', 'wk.noneWhy': 'The system only suggests a trade when the indicators agree enough; otherwise it says WAIT. Signals are stored only since persistent storage was connected.',
  'wk.sentence': 'This week the system identified {n} potential trades: {w} hit the target (profit), {l} were stopped out (loss), {e} expired without reaching either, and {o} are still open.', 'wk.sentence2': 'Net result:', 'wk.perOz': 'per ounce',
  'wk.lotExample': 'For example, entering every trade with 0.10 lot: {v} (before spread and commissions).',
  'wk.disclaimer': 'Win rate = target hits out of trades that hit either target or stop; expired trades are included in the R total. R = risk unit: +1R means a profit equal to the stop distance. Results assume entry at the signal price, without spread, commissions or slippage — real results would be somewhat weaker. Each signal counts once: a new signal on the same horizon counts only after the previous one finished.',
  'wk.signals': 'Trades', 'wk.wins': 'Profit (target)', 'wk.losses': 'Loss (stop)', 'wk.expired': 'Expired', 'wk.open': 'Open', 'wk.small': 'small sample', 'wk.totalR': 'Total', 'wk.maxDD': 'Max drawdown {v}R', 'wk.lossStreak': 'Max losing streak: {n}',
  'wk.curve': 'Cumulative result during the week (R)', 'wk.methods': 'Which methods worked this week', 'wk.methodsNote': 'For each method: how trades ended when the method supported their direction vs. when it pointed against them. A good method shows a positive result when supporting and negative when against. With a small sample this is only indicative.',
  'wk.method': 'Method', 'wk.supported': 'When supporting', 'wk.against': 'When against', 'wk.byHorizon': 'By horizon', 'wk.byDayDir': 'By direction and day', 'wk.best': 'Best trade', 'wk.worst': 'Worst trade',
  'wk.all': 'All potential trades', 'wk.duration': 'Duration', 'wk.min': '{n} min', 'wk.hours': '{n} h', 'wk.supportedBy': 'Supporting methods', 'wk.clickRow': 'Click a row to see which methods supported the trade.',
  'wk.cardTitle': 'This week so far', 'wk.cardReady': 'The weekly summary is ready', 'wk.cardOpen': 'Full summary',
  'm.structure': 'Market structure (BOS/CHoCH)', 'm.ema': 'Moving averages (EMA 20/50/200)', 'm.htf': 'Higher-timeframe confirmation', 'm.rsi': 'RSI', 'm.macd': 'MACD', 'm.location': 'Demand/supply zones (FVG, OB, S/R)', 'm.pattern': 'Candle patterns', 'm.breakout': 'Breakouts & false breakouts',
  'nav.dashboard': 'Dashboard', 'nav.analysis': 'Technical analysis', 'nav.forecasts': 'Forecasts', 'nav.demo': 'Demo account', 'nav.journal': 'Trading journal',
  'nav.risk': 'Risk management', 'nav.news': 'News & events', 'nav.chat': 'AI analyst', 'nav.backtest': 'Backtesting', 'nav.alerts': 'Alerts', 'nav.system': 'System & sources',
  'nav.soon': 'Next phase', 'nav.lang': 'עברית',
  'conn.live': 'Live', 'conn.down': 'Disconnected', 'conn.closed': 'Market closed', 'conn.server': 'No server connection',
  'banner.simulated': 'SIMULATED DATA — not real prices. Development mode only (DATA_PROVIDER=simulated).',
  'banner.proxy': 'Proxy price: PAXG/USDT (gold-backed token) from Binance — close to XAU/USD but not identical. Absolute prices differ from your broker\'s — forecasts show distances (in $) from the entry instead.',
  'banner.down': 'Data source disconnected — new signals and demo orders are paused until the connection is restored.',
  'banner.closed': 'The gold market is closed — no new signals until it reopens.',
  'banner.server': 'No connection to the GOLD AI server — reconnecting…',
  'banner.storageError': 'Database connection problem — new trades and forecasts may not be saved',
  'banner.hybrid': 'Live price: real XAU/USD (Swissquote). Historical candles are PAXG shifted by the measured gap ({b}$) — a good approximation of shape; older candle levels may deviate slightly.',
  'banner.polling': 'Price updates every {n} seconds (not real-time). 5m and 15m forecasts are less reliable in this mode; demo SL/TP are also checked against each 1-minute candle\'s high/low.',
  'banner.storage': 'No database configured: forecast history and demo trades are temporary and will be erased on the next deploy. Configure Supabase to keep them.',
  'price.change': 'Daily change', 'price.noQuotes': 'Not provided', 'price.high': 'Day high', 'price.low': 'Day low', 'price.spread': 'Spread', 'price.updated': 'Updated', 'price.source': 'Source',
  'state.bullish': 'Bullish', 'state.bearish': 'Bearish', 'state.range': 'Ranging', 'state.title': 'Market state',
  'tf.1m': '1m', 'tf.5m': '5m', 'tf.15m': '15m', 'tf.30m': '30m', 'tf.1h': '1H', 'tf.4h': '4H', 'tf.1d': '1D',
  'h.5m': '5 min', 'h.15m': '15 min', 'h.1h': '1 hour', 'h.4h': '4 hours', 'h.24h': '24 hours',
  'layer.ema': 'EMA', 'layer.sr': 'S/R', 'layer.fvg': 'FVG', 'layer.ob': 'Order Blocks', 'layer.structure': 'BOS/CHoCH', 'layer.liquidity': 'Liquidity', 'layer.fib': 'Fibonacci', 'layer.patterns': 'Patterns', 'layer.swings': 'Swings',
  'ind.title': 'Indicators', 'ind.rsi': 'RSI (14)', 'ind.macd': 'MACD histogram', 'ind.atr': 'ATR (14)', 'ind.ema20': 'EMA 20', 'ind.ema50': 'EMA 50', 'ind.ema200': 'EMA 200',
  'dash.forecasts': 'Forecasts by horizon', 'dash.levels': 'Key levels', 'dash.allForecasts': 'Full details →', 'dash.analysisAt': 'Analysis on closed candles · last candle',
  'lvl.resistance': 'Resistance', 'lvl.support': 'Support', 'lvl.touches': '{n} touches',
  'dir.LONG': 'LONG', 'dir.SHORT': 'SHORT', 'dir.WAIT': 'WAIT',
  'pick.title': 'Trade of the day', 'pick.short': 'Daily trades', 'pick.failed': 'Filters it did not pass', 'pick.risk': 'Lower confidence than a regular signal — consider smaller risk.', 'pick.allPassed': '✓ Passed all filters', 'pick.why': 'Picked automatically because today had fewer signals than the daily minimum. The candidate with the fewest conflicts; measured separately.', 'wk.kind.signal': '📈 Regular signals', 'wk.kind.pick': '⭐ Daily trades',
  'tg.title': 'Telegram alerts', 'tg.needToken': 'The server does not see TELEGRAM_BOT_TOKEN — step 2 below (make sure you deployed)', 'tg.needChat': 'Token OK ✓ — TELEGRAM_CHAT_ID missing (steps 3–4)', 'tg.what': 'A phone message for every potential trade, its outcome (target/stop/expiry), a weekly summary on Friday night, and an alert when the data source disconnects. Free.', 'tg.active': 'Active', 'tg.partial': 'Chat ID missing', 'tg.bot': 'Bot', 'tg.chats': 'Connected chats', 'tg.horizons': 'Horizons sent', 'tg.lastSent': 'Last message', 'tg.test': 'Send test message', 'tg.sent': 'Sent — check Telegram', 'tg.notConfigured': 'Telegram is not configured on the server', 'tg.wait': 'One test per minute', 'tg.noChats': 'No connected chat — set TELEGRAM_CHAT_ID',
  'tg.s1': 'In Telegram: open @BotFather, send /newbot and pick a name. You get a token.', 'tg.s2': 'In Railway → Variables: add TELEGRAM_BOT_TOKEN with the token (never paste it in chat or screenshots).', 'tg.s3': 'After the redeploy, open your bot and send /start — it replies with your chat ID.', 'tg.s4': 'Add a Railway variable TELEGRAM_CHAT_ID with that number.', 'tg.s5': 'Come back here and press "Send test message".',
  'fc.agreement': 'Indicator agreement', 'fc.agreementNote': 'No trade right now — this only shows how much the indicators agree, not trade quality.', 'fc.lean': 'Lean', 'fc.leanNone': 'Neutral', 'fc.trg.title': 'What must happen for a signal', 'fc.trg.above': 'A {tf} close above {lvl} clears the obstacle — then {dir} is re-evaluated', 'fc.trg.below': 'A {tf} close below {lvl} clears the obstacle — then {dir} is re-evaluated', 'fc.trg.htf': 'The confirmation timeframe ({htf}) must align with {dir}', 'fc.trg.rsi': 'Wait for a pullback — RSI must come off the extreme before a {dir}', 'fc.trg.score': 'Combined score of at least 0.30 and quality 60+ (now {s} and {q})', 'fc.trg.note': 'A necessary condition, not a promise — re-checked on every candle close.',
  'fc.entry': 'Entry zone', 'fc.sl': 'Stop Loss', 'fc.tp': 'Take Profit', 'fc.rr': 'Risk/Reward', 'fc.quality': 'Signal quality', 'fc.qualityNote': 'Indicator agreement score (0–100) — not a probability of success.',
  'fc.prob': 'Probability of success', 'fc.probNone': 'Not shown — the model has not been statistically calibrated. The real hit rate is measured below from live forecasts.',
  'fc.why': 'Why?', 'fc.alt': 'Alternative scenario', 'fc.invalid': 'What invalidates it', 'fc.waitWhy': 'Why WAIT', 'fc.basedOn': 'Based on {tf} candles + {htf} confirmation', 'fc.dataTime': 'Data from ',
  'fc.perf': 'Real forecast performance', 'fc.perfNote': 'Every LONG/SHORT forecast is stored immutably. Outcomes are checked on 1-minute candles: target, stop, or expiry after 6 candles. Rates are flagged reliable only after 30 resolved forecasts.',
  'fc.total': 'Forecasts', 'fc.resolved': 'Resolved', 'fc.win': 'Win rate', 'fc.avgR': 'Avg R', 'fc.few': '(small sample)', 'fc.history': 'Forecast history', 'fc.noHistory': 'No LONG/SHORT forecasts stored yet.',
  'fc.res.tp': 'Target ✓', 'fc.res.sl': 'Stop ✗', 'fc.res.expired': 'Expired', 'fc.res.open': 'Open', 'fc.useInDemo': 'Open a demo trade from this forecast', 'fc.atMarket': 'At market', 'fc.distBelow': '{d}$ below entry', 'fc.distAbove': '{d}$ above entry', 'fc.res.void': 'Voided — price source changed',
  'fc.proxyNote': 'The site is currently on PAXG, not XAU/USD, so absolute prices don\'t match your broker. Enter at market on your broker and place SL/TP by the $ distances.',
  'f.structure.+': 'Bullish structure — last {ev} broke a high at {lvl} ({ago} candles ago)', 'f.structure.-': 'Bearish structure — last {ev} broke a low at {lvl} ({ago} candles ago)', 'f.structure.0': 'No clear market structure yet',
  'f.ema.+': 'Price above {up} of {all} moving averages (20/50/200)', 'f.ema.-': 'Price above only {up} of {all} moving averages', 'f.ema.0': 'Price mixed around the moving averages ({up}/{all})',
  'f.htf.+': 'Confirmation timeframe ({tf}) is bullish', 'f.htf.-': 'Confirmation timeframe ({tf}) is bearish', 'f.htf.0': 'Confirmation timeframe ({tf}) is ranging',
  'f.rsi.+': 'RSI {v} — positive momentum', 'f.rsi.-': 'RSI {v} — negative momentum', 'f.rsi.0': 'RSI {v} — neutral',
  'f.rsiOB': 'RSI {v} — overbought, pullback risk', 'f.rsiOS': 'RSI {v} — oversold, bounce potential',
  'f.macd.+': 'MACD positive ({h}) — rising momentum', 'f.macd.-': 'MACD negative ({h}) — falling momentum', 'f.macd.0': 'MACD neutral',
  'f.locDemand': 'Price at a demand/support area (FVG, order block or support)', 'f.locSupply': 'Price at a supply/resistance area', 'f.locBoth': 'Price squeezed between support and resistance — no location edge', 'f.locMid': 'Price not near a significant area',
  'f.pattern.+': 'Bullish candle pattern: {name}', 'f.pattern.-': 'Bearish candle pattern: {name}', 'f.noPattern': 'No significant candle pattern recently',
  'f.breakout.+': 'Upside breakout of {lvl}', 'f.breakout.-': 'Downside break of {lvl}', 'f.falseBreak.+': 'Possible false break below {lvl} (seller trap)', 'f.falseBreak.-': 'Possible false break above {lvl} (buyer trap)', 'f.noBreak': 'No breakout in recent candles',
  'w.weak': 'Weak combined score ({s}) — no clear direction', 'w.mixed': 'Indicators disagree (quality {q}/100)', 'w.htf': 'Conflicts with the confirmation timeframe ({tf})', 'w.overbought': 'RSI {v} — overbought, no chasing longs', 'w.oversold': 'RSI {v} — oversold, no chasing shorts',
  'w.noRoom': 'Obstacle too close at {lvl} — not enough room to target vs. risk', 'w.disconnected': 'Data source disconnected — signals paused', 'w.closed': 'Market closed', 'w.noData': 'Not enough history for this horizon',
  'alt.long': 'If a candle closes below {lvl}, the setup is void and price may continue to the next support ({to}).', 'alt.short': 'If a candle closes above {lvl}, the setup is void and price may continue to the next resistance ({to}).',
  'alt.wait': 'Consider entries only after a break and close above {up} (long) or below {down} (short).',
  'inv.close': 'A {tf} close beyond {lvl}', 'inv.chochDown': 'Bearish change of character (CHoCH) on {tf}', 'inv.chochUp': 'Bullish change of character (CHoCH) on {tf}', 'inv.htf': 'Trend reversal on the confirmation timeframe ({tf})', 'inv.time': 'Target not reached within {bars} {tf} candles',
  'st.priceAboveE50': 'Price above EMA 50', 'st.priceBelowE50': 'Price below EMA 50', 'st.e50AboveE200': 'EMA 50 above EMA 200', 'st.e50BelowE200': 'EMA 50 below EMA 200',
  'st.structUp': 'Structure: higher highs and lows', 'st.structDown': 'Structure: lower highs and lows', 'st.slopeUp': 'EMA 20 slope positive ({v} ATR)', 'st.slopeDown': 'EMA 20 slope negative ({v} ATR)', 'st.slopeFlat': 'EMA 20 slope flat ({v} ATR)',
  'pat.bullish_engulfing': 'Bullish engulfing', 'pat.bearish_engulfing': 'Bearish engulfing', 'pat.hammer': 'Hammer', 'pat.hanging_man': 'Hanging man', 'pat.shooting_star': 'Shooting star', 'pat.inverted_hammer': 'Inverted hammer', 'pat.doji': 'Doji', 'pat.inside_bar': 'Inside bar', 'pat.morning_star': 'Morning star', 'pat.evening_star': 'Evening star',
  'patx.bullish_engulfing': 'An up candle whose body engulfs the previous down candle — buyers took control.', 'patx.bearish_engulfing': 'A down candle whose body engulfs the previous up candle — sellers took control.',
  'patx.hammer': 'Long lower wick after a decline — rejection of lower prices.', 'patx.hanging_man': 'Long lower wick after a rally — warning of weakness.', 'patx.shooting_star': 'Long upper wick after a rally — rejection of higher prices.',
  'patx.inverted_hammer': 'Long upper wick after a decline — buyers testing.', 'patx.doji': 'Open and close almost equal — indecision.', 'patx.inside_bar': 'Candle inside the previous range — compression before a move.',
  'patx.morning_star': 'Three candles: decline, pause, strong rally — bullish reversal.', 'patx.evening_star': 'Three candles: rally, pause, strong decline — bearish reversal.',
  'an.structure': 'Market structure', 'an.zones': 'Zones', 'an.levels': 'Support & resistance', 'an.fib': 'Fibonacci', 'an.patterns': 'Candle patterns', 'an.breakouts': 'Breakouts', 'an.state': 'Market state — why?', 'an.none': 'None detected',
  'an.bos': 'BOS — break of structure: a close beyond a prior swing in the trend direction. The trend continues.', 'an.choch': 'CHoCH — change of character: a structure break against the prior trend. First sign of a reversal.',
  'an.fvg.1': 'Bullish FVG — a price gap left by a sharp move up. Price tends to return to fill it; often acts as support.', 'an.fvg.-1': 'Bearish FVG — a price gap left by a sharp move down. Often acts as resistance on a retest.',
  'an.ob.1': 'Bullish order block — the last down candle before a move that broke structure upward. Likely institutional buying area.', 'an.ob.-1': 'Bearish order block — the last up candle before a move that broke structure downward. Possible supply area.',
  'an.liq.EQH': 'Equal highs — sell-stops rest above (liquidity). Price is often drawn to take them.', 'an.liq.EQL': 'Equal lows — buy-stops rest below (liquidity).',
  'an.liq.PDH': 'Previous day high — a liquidity level many traders watch.', 'an.liq.PDL': 'Previous day low — a liquidity level many traders watch.',
  'an.state.fresh': 'fresh', 'an.state.mitigated': 'partly tested', 'an.state.swept': 'swept', 'an.bo.breakout': 'Breakout', 'an.bo.false': 'Possible false breakout',
  'an.fibx': 'Retracement levels of the last swing ({from} → {to}). 0.5 and 0.618 are the most watched.',
  'demo.title': 'Demo account', 'demo.virtual': 'Virtual money only — no connection to real funds', 'demo.balance': 'Balance', 'demo.equity': 'Equity', 'demo.floating': 'Open P/L', 'demo.todayPnl': "Today's P/L", 'demo.tradesToday': 'Trades today',
  'demo.ticket': 'New order', 'demo.buy': 'Buy', 'demo.sell': 'Sell', 'demo.lots': 'Lots', 'demo.sl': 'Stop Loss (price)', 'demo.tp': 'Take Profit (price, optional)', 'demo.reason': 'Entry reason', 'demo.horizon': 'Supporting forecast',
  'demo.none': 'None', 'demo.fromForecast': 'Fill from forecast', 'demo.sizeByRisk': 'Size by risk', 'demo.riskPreview': 'Trade risk: {usd} ({pct}% of equity) · max allowed {max}%', 'demo.submit': 'Place order',
  'demo.positions': 'Open positions', 'demo.noPositions': 'No open positions', 'demo.close': 'Close', 'demo.rejected': 'Blocked orders', 'demo.settings': 'Risk limits', 'demo.save': 'Save', 'demo.reset': 'Reset account',
  'demo.resetConfirm': 'Open a new $10,000 demo account? The current account stays in the journal but becomes inactive.', 'demo.saved': 'Saved', 'demo.opened': 'Trade opened', 'demo.closed': 'Trade closed',
  'demo.side': 'Side', 'demo.entry': 'Entry', 'demo.exit': 'Exit', 'demo.pnl': 'P/L', 'demo.time': 'Time', 'demo.limitsHit': 'Daily limit reached — new orders are blocked until tomorrow.',
  'set.maxRiskPct': 'Max risk per trade (%)', 'set.dailyLossPct': 'Daily loss limit (%)', 'set.maxTradesPerDay': 'Max trades per day', 'set.commissionPerLot': 'Commission per lot ($)', 'set.slippage': 'Slippage ($)', 'set.contractSize': 'Contract size (oz per lot)',
  'e.noLivePrice': 'No fresh live price — cannot open or close trades', 'e.badSide': 'Invalid side', 'e.badLots': 'Invalid lot size (0.01–50)', 'e.badSl': 'Stop loss must be below price for buys / above for sells',
  'e.badTp': 'Take profit must be above price for buys / below for sells', 'e.dailyLoss': 'Blocked: daily loss limit reached ({pct}%)', 'e.maxTrades': 'Blocked: max {n} trades per day reached',
  'e.riskTooHigh': 'Blocked: trade risk (${risk}) exceeds the allowed ${max}. Reduce lots or tighten the stop.', 'e.notFound': 'Position not found', 'e.network': 'Server communication error',
  'cr.sl': 'Stop', 'cr.tp': 'Target', 'cr.manual': 'Manual', 'cr.feed': 'Voided — price source changed',
  'j.title': 'Trading journal', 'j.trades': 'Trades', 'j.daily': 'Daily', 'j.weekly': 'Weekly', 'j.monthly': 'Monthly', 'j.period': 'Period', 'j.wins': 'Wins', 'j.winRate': 'Win rate', 'j.noTrades': 'No closed trades yet.', 'j.supporting': 'Supporting indicators', 'j.result': 'Result', 'j.immutable': 'Records are stored as events that cannot be edited or deleted.',
  'risk.title': 'Risk calculator', 'risk.account': 'Account size ($)', 'risk.pct': 'Risk per trade (%)', 'risk.slDist': 'Stop distance ($ per oz)', 'risk.rr': 'Risk/reward (1:X)', 'risk.contract': 'Contract size (oz per lot)', 'risk.step': 'Lot step',
  'risk.commission': 'Commission per lot ($)', 'risk.lots': 'Position size', 'risk.loss': 'Loss if stopped', 'risk.profit': 'Profit at target', 'risk.tooSmall': 'Position below the 0.01-lot minimum — raise risk or tighten the stop.',
  'risk.note': 'At most brokers one XAU/USD lot is 100 oz, so a $1 move is worth $100 per lot. Check your broker’s contract specification.', 'risk.useDemo': 'From demo account', 'risk.limits': 'Daily limits in the demo account',
  'risk.atrHint': 'Current ATR ({tf}): ${v} — 1–2 ATR stops are common in day trading', 'risk.useAtr': 'Use 1.5×ATR',
  'sys.title': 'System & data sources', 'sys.market': 'Market data source', 'sys.provider': 'Provider', 'sys.instrument': 'Instrument', 'sys.connected': 'Connection', 'sys.marketOpen': 'Market', 'sys.lastTick': 'Last price', 'sys.lastCandle': 'Last candle update', 'sys.error': 'Error',
  'sys.storageError': 'Storage error', 'sys.basis': 'Measured gap XAU − PAXG', 'sys.note': 'Note', 'sys.updates': 'Update rate', 'sys.everyN': 'Every {n}s (polling)', 'sys.stream': 'Real-time stream', 'sys.yes': 'Yes', 'sys.no': 'No', 'sys.open': 'Open', 'sys.closed': 'Closed', 'sys.services': 'External services', 'sys.configured': 'Configured', 'sys.notConfigured': 'Not configured', 'sys.requires': 'Requires', 'sys.paid': 'Paid / subscription', 'sys.free': 'Free',
  'sys.phase': 'Phase', 'sys.storage': 'Storage', 'sys.persistent': 'Persistent (Supabase)', 'sys.ephemeral': 'Temporary — erased on redeploy', 'sys.howto': 'How to connect', 'sys.howtoText': 'Set environment variables on the server (Railway: service → Variables). Keys stay on the server and are never sent to the browser. Full list in .env.example.',
  'svc.oanda': 'OANDA — real-time XAU/USD (free practice account)', 'svc.twelvedata': 'Twelve Data — real XAU/USD (free plan: ~2 min updates; real-time with a subscription)', 'svc.swissquote': 'Swissquote — live XAU/USD quote (public, no key, unofficial)', 'svc.binance': 'Binance — PAXG/USDT candles (no key)', 'svc.supabase': 'Supabase — persistent database', 'svc.openai': 'OpenAI — explanations & analyst chat', 'svc.news': 'News & economic calendar API', 'svc.telegram': 'Telegram — alerts', 'svc.mt5': 'MetaTrader 5 — demo account',
  'soon.title': 'Under construction — next phase', 'soon.text': 'This feature is planned for the next phase. To avoid showing made-up data, it stays unavailable until connected to a real data source.', 'soon.needs': 'Will require:',
  'soon.news': 'A news and economic-calendar API (paid at most providers)', 'soon.chat': 'An OpenAI API key. The chat will answer only from the platform’s market data and analysis, with timestamps.', 'soon.backtest': 'A backtest engine with spreads, commissions, slippage and out-of-sample testing', 'soon.alerts': 'A Telegram bot / email service',
  'common.loading': 'Loading…', 'common.resetForm': 'Reset to defaults', 'common.noData': 'No data', 'common.ago': '{n} ago', 'common.sec': 's', 'common.min': 'm', 'common.disclaimer': 'GOLD AI is an analysis and learning tool, not investment advice. Trading gold, especially with leverage, carries high risk.',
};

export type Lang = 'he' | 'en';
const DICTS: Record<Lang, Dict> = { he, en };

interface I18n { lang: Lang; dir: 'rtl' | 'ltr'; setLang: (l: Lang) => void; t: (key: string, p?: Record<string, string | number>) => string; tm: (m: Msg | null | undefined, score?: number) => string }
const Ctx = createContext<I18n>(null as unknown as I18n);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('goldai.lang') as Lang) || 'he');
  const setLang = (l: Lang) => { setLangState(l); localStorage.setItem('goldai.lang', l); };
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  }, [lang]);
  const value = useMemo<I18n>(() => {
    const d = DICTS[lang];
    const t = (key: string, p?: Record<string, string | number>) => {
      let s = d[key] ?? he[key] ?? key;
      if (p) for (const [k, v] of Object.entries(p)) {
        let val = String(v);
        if (k === 'name' && d['pat.' + v]) val = d['pat.' + v];
        if (k === 'st' && d['state.' + v]) val = d['state.' + v];
        if (k === 'tf' && d['tf.' + v]) val = d['tf.' + v];
        if (k === 'htf' && d['tf.' + v]) val = d['tf.' + v];
        s = s.split(`{${k}}`).join(val);
      }
      return s;
    };
    const tm = (m: Msg | null | undefined, score?: number) => {
      if (!m) return '';
      if (score !== undefined) {
        const sk = `${m.key}.${score > 0.15 ? '+' : score < -0.15 ? '-' : '0'}`;
        if (d[sk] || he[sk]) return t(sk, m.p);
      }
      return t(m.key, m.p);
    };
    return { lang, dir: lang === 'he' ? 'rtl' : 'ltr', setLang, t, tm };
  }, [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
