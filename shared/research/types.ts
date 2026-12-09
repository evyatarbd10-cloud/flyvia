/* טיפוסי המחקר — משותפים לשרת ולממשק */
import type { Msg } from '../types';
import type { Metrics, StrategyDef } from './backtest';
import type { MethodId, RegimeKind } from './features';

export type StrategyStatus = 'rejected' | 'research' | 'forward' | 'awaiting_approval' | 'active' | 'retired';

export interface Check { id: string; ok: boolean | null; value: string | null; target: string }

export interface RegimeRow { kind: RegimeKind; value: string; n: number; winRate: number | null; exp: number }

export interface ForwardTrade {
  strategyId: string; dir: 1 | -1; signalTime: number; entryTime: number; exitTime: number | null;
  entry: number; exit: number | null; sl: number; tp: number; result: 'tp' | 'sl' | 'timeout' | null; pnl: number | null; r: number | null;
  /** אסטרטגיה עם שלושה יעדים */ tps?: [number, number, number]; tpHits?: number; stop?: number; realized?: number;
  /** החלטת Smart Trade Filter בזמן האיתות (רק מאושר נשלח כהתראה) */ stf?: { decision: string; score: number; fails: string[]; waits: string[] };
}

export interface StrategyRecord {
  id: string; version: number; key: string; def: StrategyDef; createdAt: number; runId: string; parentId: string | null;
  status: StrategyStatus; reason: Msg | null;
  source: string; range: { from: number; to: number; bars: number };
  train: Metrics; val: Metrics; test: Metrics; oos: Metrics; all: Metrics;
  wf: { folds: { n: number; exp: number }[]; positive: number; total: number };
  robust: { variants: { label: string; n: number; exp: number }[]; share: number };
  baseline: { random: number; ema: number | null; beats: boolean };
  regimes: RegimeRow[];
  fdr: boolean; overfit: number | null;
  checks: Check[]; score: number;
  /** עקומת R מצטברת (אימון→אימות→בדיקה) לגרף */
  curve: { t: number; r: number; seg: 0 | 1 | 2 }[];
}

export interface TestedRow {
  key: string; size: number; ordered: boolean; regime: string | null; tf: string; slAtr: number; rr: number;
  trainN: number; trainExp: number; trainWin: number | null; p: number; fdr: boolean;
  valN: number | null; valExp: number | null; valWin: number | null;
  outcome: 'rejected' | 'saved'; reason: string;
}

export interface Hypothesis { id: string; source: 'lessons' | 'combos' | 'filters'; text: Msg; methods: MethodId[]; status: 'pending' | 'tested'; result: Msg | null;
  /** במסננים: supported = שיפר באימות ובבדיקה, rejected = לא שיפר, mixed = לא חד-משמעי */ verdict?: 'supported' | 'rejected' | 'mixed' }

export interface RunSummary {
  id: string; startedAt: number; finishedAt: number; durationMs: number; source: string;
  ranges: { tf: string; from: number; to: number; bars: number; split: [number, number] }[];
  costs: { spread: number; slippage: number; commission: number }; budget: number;
  tested: TestedRow[];
  counts: { combos: number; backtests: number; validated: number; saved: number; forward: number; rejected: number };
  methodLift: { method: MethodId; n: number; withExp: number; withoutExp: number; lift: number }[];
  hypotheses: Hypothesis[];
  conclusions: Msg[];
  testLooks: number;
  error: string | null;
}

export interface Lesson {
  forecastId: string; at: number; result: string; pnlR: number; mfeR: number | null; maeR: number | null;
  entryTiming: 'early' | 'late' | 'ok' | null; againstHtf: boolean | null;
  stopAtr: number | null; stopVerdict: 'tight' | 'wide' | 'ok' | null; tpVerdict: 'unrealistic' | 'nearMiss' | 'ok' | null;
  useful: string[]; misleading: string[];
  similar: { n: number; winRate: number | null } | null;
  cause: 'entry' | 'market' | 'management' | 'none';
  notes: Msg[];
}

export interface ChangeLogEntry { at: number; kind: string; text: Msg }
