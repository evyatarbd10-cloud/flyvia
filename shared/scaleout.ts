/* שלושה יעדים לכל עסקה (TP1/TP2/TP3).
   ניהול: שליש מהפוזיציה נסגר בכל יעד. אחרי TP1 הסטופ עובר למחיר הכניסה (Break-even) — הסיכון רק קטן, לא גדל.
   כללים שמרניים בתוך נר אחד (הסדר בתוך הנר לא ידוע):
   • נר שנוגע גם בסטופ וגם ביעד — נספר סטופ.
   • נר שבו הושג יעד ואז נגע גם בסטופ החדש (הכניסה) — יתרת הפוזיציה נסגרת בכניסה באותו נר. */

export const TP_SHARE = 1 / 3;
/** יעדי ברירת מחדל במכפלות של הסיכון (R) כשאין רמות מחיר */
export const TP_R = [1, 2, 3] as const;

export interface ScaleState {
  dir: 1 | -1;
  entry: number;
  tps: [number, number, number];
  /** הסטופ הנוכחי (זז לכניסה אחרי TP1) */
  stop: number;
  /** כמה יעדים הושגו (0–3) */
  hits: number;
  /** רווח ממומש מהחלקים שנסגרו — בדולרים לאונקייה, משוקלל לפי החלק */
  realized: number;
  done: boolean;
  /** מחיר הסגירה של היתרה (סטופ / כניסה / יעד אחרון / סגירה בזמן) */
  exit: number | null;
  /** קידום סטופ: כל `trail` דולר של תנועה לטובה הסטופ מתקדם — שלב n → כניסה + (n−1)×trail. 0 = בלי */
  trail: number;
  /** כמה שלבי קידום הושגו */
  steps: number;
  /** false = שלבי 30 הפיפס רק נספרים להודעה, הסטופ לא זז (הסטופ זז רק ב-TP1). חסר = הכלל הישן (הסטופ מתקדם) */
  trailMove?: boolean;
  /** אחרי כמה יעדים הסטופ עובר לכניסה (1 = TP1, 2 = TP2). חסר = 1 */
  beAt?: number;
  /** 'sl' = נסגרה בסטופ (כולל Break-even אחרי יעד), 'tp' = כל שלושת היעדים */
  closedBy: 'sl' | 'tp' | 'time' | null;
}

export function scaleStart(dir: 1 | -1, entry: number, sl: number, tps: [number, number, number], trail = 0, trailMove = true, beAt = 1): ScaleState {
  return { dir, entry, tps, stop: sl, hits: 0, realized: 0, done: false, exit: null, closedBy: null, trail, steps: 0, trailMove, beAt };
}

const remaining = (s: ScaleState) => 1 - s.hits * TP_SHARE;

function closeRest(s: ScaleState, price: number, by: ScaleState['closedBy']) {
  s.realized += remaining(s) * (price - s.entry) * s.dir;
  s.exit = price; s.closedBy = by; s.done = true;
}

/** מתקדם בנר אחד. מחזיר את מספר היעדים שהושגו בנר הזה */
export function scaleStep(s: ScaleState, high: number, low: number): number {
  if (s.done) return 0;
  const touched = (p: number) => (s.dir === 1 ? low <= p : high >= p);
  const reached = (p: number) => (s.dir === 1 ? high >= p : low <= p);
  if (touched(s.stop)) { closeRest(s, s.stop, 'sl'); return 0; }
  let got = 0;
  while (s.hits < 3 && reached(s.tps[s.hits])) {
    s.realized += TP_SHARE * (s.tps[s.hits] - s.entry) * s.dir;
    s.hits++; got++;
  }
  if (s.hits === 3) { s.exit = s.tps[2]; s.closedBy = 'tp'; s.done = true; return got; }
  const before = s.stop;
  const better = (p: number) => { if ((p - s.stop) * s.dir > 0) s.stop = p; };
  if (got && s.hits >= (s.beAt ?? 1)) better(s.entry);
  // קידום סטופ לפי מרחק: כל שלב של `trail` דולר לטובה
  if (s.trail > 0) {
    const fav = s.dir === 1 ? high - s.entry : s.entry - low;
    const n = Math.floor(fav / s.trail + 1e-9);
    if (n > s.steps) { s.steps = n; if (s.trailMove !== false) better(s.entry + s.dir * s.trail * (n - 1)); }
  }
  // הסטופ זז בנר הזה ואותו נר נגע בו — הסדר בתוך הנר לא ידוע, ולכן סוגרים (שמרני)
  if (s.stop !== before && touched(s.stop)) closeRest(s, s.stop, 'sl');
  return got;
}

/** סגירה בזמן (פקיעה) במחיר נתון */
export function scaleExpire(s: ScaleState, price: number) { if (!s.done) closeRest(s, price, 'time'); }

/** רווח כולל בדולרים לאונקייה (לפני עלויות) */
export const scalePnl = (s: ScaleState) => s.realized;

/** שלושה יעדים לפי R מנקודת כניסה, כשאין רמות */
export function tpsByR(dir: 1 | -1, entry: number, risk: number, rs: readonly number[] = TP_R): [number, number, number] {
  return [entry + dir * risk * rs[0], entry + dir * risk * rs[1], entry + dir * risk * rs[2]];
}
