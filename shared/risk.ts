/* GOLD AI — חישובי ניהול סיכונים */

export interface Spec { contractSize: number; lotStep: number; minLot: number; maxLot: number }
/** מפרט נפוץ ל-XAU/USD: לוט = 100 אונקיות. יש לבדוק מול המפרט של הברוקר */
export const DEFAULT_SPEC: Spec = { contractSize: 100, lotStep: 0.01, minLot: 0.01, maxLot: 50 };

export function positionSize(opts: { balance: number; riskPct: number; slDistance: number; spec?: Spec; commissionPerLot?: number }) {
  const spec = opts.spec ?? DEFAULT_SPEC;
  const riskMoney = (opts.balance * opts.riskPct) / 100;
  const perLot = opts.slDistance * spec.contractSize + (opts.commissionPerLot ?? 0);
  if (!(perLot > 0) || !(riskMoney > 0)) return { lots: 0, riskMoney, lossAtSl: 0, tooSmall: true };
  const raw = riskMoney / perLot;
  const lots = Math.min(spec.maxLot, Math.floor(raw / spec.lotStep + 1e-9) * spec.lotStep);
  const rounded = Math.round(lots * 100) / 100;
  return { lots: rounded, riskMoney, lossAtSl: rounded * perLot, tooSmall: rounded < spec.minLot };
}

export const pnlUsd = (dir: 1 | -1, entry: number, exit: number, lots: number, contractSize = DEFAULT_SPEC.contractSize) =>
  (exit - entry) * dir * lots * contractSize;
