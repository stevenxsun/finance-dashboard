import { INTERNAL_CATEGORY, OPERATING_EXCLUDED_CATEGORIES, REFUNDS_CATEGORY } from "./holistic";

/**
 * Flow types: the roll-up dimension on top of categories.
 *
 * A category says *what* a transaction was ("Groceries & Supermarkets");
 * its flow type says how it counts:
 * - earned_income: money earned (salary, rental/dividend income, tax refunds)
 * - living_expense: normal family-life spending (refunds offset it)
 * - non_operating: credits/debts that are neither income nor expenses
 *   (investment transfers, family transfers, loan drawdowns/repayments)
 * - internal: movements between own accounts (card repayments) — excluded
 *   from every total
 */
export const FLOW_TYPES = ["earned_income", "living_expense", "non_operating", "internal"] as const;
export type FlowType = (typeof FLOW_TYPES)[number];

export const FLOW_TYPE_LABELS: Record<FlowType, string> = {
  earned_income: "Earned income",
  living_expense: "Living expense",
  non_operating: "Non-operating",
  internal: "Internal (excluded)",
};

export const FLOW_TYPE_SHORT_LABELS: Record<FlowType, string> = {
  earned_income: "Earned",
  living_expense: "Living",
  non_operating: "Non-operating",
  internal: "Internal",
};

export function isFlowType(value: unknown): value is FlowType {
  return typeof value === "string" && (FLOW_TYPES as readonly string[]).includes(value);
}

/** Parse the page-specific `flow` URL param; invalid/absent means "all". */
export function parseFlowTypeParam(value: string | string[] | undefined): FlowType | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return isFlowType(v) ? v : undefined;
}

const NON_OPERATING_EXACT = new Set<string>(OPERATING_EXCLUDED_CATEGORIES);

// Earned patterns are checked before non-operating ones so that e.g.
// "Rental & Investment Income" counts as earned (it is income), while
// "Super & Investments" (no income word) falls through to non-operating.
const EARNED_PATTERNS = /salary|wages|payroll|income|interest|dividend|tax refund|govt|government|pension|benefit/i;
// \bsuper\b (not bare "super") so "Groceries & Supermarkets" stays living.
const NON_OPERATING_PATTERNS = /transfer|investment|loan|drawdown|capital|family|superannuation|\bsuper\b|mortgage|deposit/i;

/**
 * Default flow type for a category name. Used by the seed, the migration
 * backfill (mirrored in SQL) and auto-created categories. Anything
 * unrecognised is a living expense so unknowns surface in living totals
 * until reclassified in Settings.
 */
export function defaultFlowTypeForCategoryName(name: string): FlowType {
  const trimmed = name.trim();
  if (trimmed === INTERNAL_CATEGORY) return "internal";
  if (NON_OPERATING_EXACT.has(trimmed)) return "non_operating";
  if (EARNED_PATTERNS.test(trimmed)) return "earned_income";
  if (NON_OPERATING_PATTERNS.test(trimmed)) return "non_operating";
  return "living_expense";
}

export interface FlowRow {
  flowType: FlowType;
  isDebit: boolean;
  amountCents: number;
}

export interface FlowTotals {
  creditsCents: number;
  debitsCents: number;
  /** Signed net in the flow's natural direction (see summarizeFlows). */
  netCents: number;
  count: number;
}

export interface FlowSummary {
  earned: FlowTotals;
  living: FlowTotals;
  nonOperating: FlowTotals;
  internal: FlowTotals;
  /** earned net − living net */
  operatingSurplusCents: number;
  /** operatingSurplus / earned net; null when earned net <= 0 */
  savingsRate: number | null;
  /** earned − living + non-operating net (everything except internal) */
  totalNetCents: number;
  transactionCount: number;
}

function emptyTotals(): FlowTotals {
  return { creditsCents: 0, debitsCents: 0, netCents: 0, count: 0 };
}

/**
 * Aggregate rows by flow type.
 * - earned net = credits − debits
 * - living net = debits − credits (credits such as refunds offset spend)
 * - non-operating net = credits − debits (shown as in / out / net)
 * - internal net = credits − debits (reported only as an excluded figure)
 */
export function summarizeFlows(rows: FlowRow[]): FlowSummary {
  const earned = emptyTotals();
  const living = emptyTotals();
  const nonOperating = emptyTotals();
  const internal = emptyTotals();
  const byFlow: Record<FlowType, FlowTotals> = {
    earned_income: earned,
    living_expense: living,
    non_operating: nonOperating,
    internal,
  };
  for (const row of rows) {
    const t = byFlow[row.flowType];
    if (row.isDebit) t.debitsCents += row.amountCents;
    else t.creditsCents += row.amountCents;
    t.count += 1;
  }
  earned.netCents = earned.creditsCents - earned.debitsCents;
  living.netCents = living.debitsCents - living.creditsCents;
  nonOperating.netCents = nonOperating.creditsCents - nonOperating.debitsCents;
  internal.netCents = internal.creditsCents - internal.debitsCents;
  const operatingSurplusCents = earned.netCents - living.netCents;
  return {
    earned,
    living,
    nonOperating,
    internal,
    operatingSurplusCents,
    savingsRate: earned.netCents > 0 ? operatingSurplusCents / earned.netCents : null,
    totalNetCents: operatingSurplusCents + nonOperating.netCents,
    transactionCount: rows.length,
  };
}

/** Signed net for one category total, in its flow's natural direction. */
export function categoryNetCents(flowType: FlowType, creditsCents: number, debitsCents: number): number {
  return flowType === "living_expense" ? debitsCents - creditsCents : creditsCents - debitsCents;
}

export interface LegacyRow {
  categoryName: string;
  isDebit: boolean;
  amountCents: number;
  isInternal: boolean;
}

export interface LegacyOperatingSummary {
  incomeCents: number;
  spendNetCents: number;
  netCents: number;
  transactionCount: number;
}

/**
 * The pre-flow-type "Operating cashflow" calculation, kept only so tests can
 * prove the new flow-based operating surplus matches it: rows in the four
 * hardcoded excluded categories are dropped, income is credits that are
 * neither internal nor refunds, spend is debits net of refund credits.
 */
export function legacyOperatingSummary(rows: LegacyRow[]): LegacyOperatingSummary {
  const excluded = new Set<string>(OPERATING_EXCLUDED_CATEGORIES);
  let income = 0;
  let spendGross = 0;
  let refunds = 0;
  let count = 0;
  for (const row of rows) {
    if (excluded.has(row.categoryName)) continue;
    count += 1;
    if (!row.isDebit && !row.isInternal && row.categoryName !== REFUNDS_CATEGORY) income += row.amountCents;
    if (row.isDebit && !row.isInternal) spendGross += row.amountCents;
    if (!row.isDebit && row.categoryName === REFUNDS_CATEGORY) refunds += row.amountCents;
  }
  const spendNet = spendGross - refunds;
  return { incomeCents: income, spendNetCents: spendNet, netCents: income - spendNet, transactionCount: count };
}
