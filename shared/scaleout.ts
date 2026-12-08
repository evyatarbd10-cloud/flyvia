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
  /** 'sl' = נסגרה בסטופ (כולל Break-even אחרי יעד), 'tp' = כל שלושת היעדים */
  closedBy: 'sl' | 'tp' | 'time' | null;
}

export function scaleStart(dir: 1 | -1, entry: number, sl: number, tps: [number, number, number]): ScaleState {
  return { dir, entry, tps, stop: sl, hits: 0, realized: 0, done: false, exit: null, closedBy: null };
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
  if (got && s.hits >= 1) {
    s.stop = s.entry;
    if (touched(s.stop)) closeRest(s, s.stop, 'sl');
  }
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
