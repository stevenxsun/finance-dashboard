import { INTERNAL_CATEGORY, OPERATING_EXCLUDED_CATEGORIES, REFUNDS_CATEGORY, UNCATEGORISED } from "./holistic";

/**
 * Retired category names merged into another category (20 Dec 2026:
 * "Deposits & Transfers In" merged into "Capital & Family Transfers"
 * at the owner's request — they are the same thing). Resolving a
 * merged name returns the surviving category so imports and edits
 * can never resurrect the retired one.
 */
export const MERGED_CATEGORY_ALIASES: Record<string, string> = {
  "Deposits & Transfers In": "Capital & Family Transfers",
};

export function resolveCategoryName(name: string): string {
  return MERGED_CATEGORY_ALIASES[name.trim()] ?? name.trim();
}

/**
 * Flow types: the roll-up dimension on top of categories.
 *
 * A category says *what* a transaction was ("Groceries & Supermarkets");
 * its flow type says how it counts:
 * - earned_income: money earned (salary, rental/dividend income, tax refunds)
 * - living_expense: normal family-life spending (refunds offset it)
 * - mortgage: mortgage/loan repayments — tracked separately from living
 *   expenses and from non-operating flows; excluded from operating surplus
 * - non_operating: credits/debts that are neither income nor expenses
 *   (investment transfers, family transfers, loan drawdowns)
 * - internal: movements between own accounts (card repayments) — excluded
 *   from every total
 */
export const FLOW_TYPES = ["earned_income", "living_expense", "mortgage", "non_operating", "internal"] as const;
export type FlowType = (typeof FLOW_TYPES)[number];

export const FLOW_TYPE_LABELS: Record<FlowType, string> = {
  earned_income: "Earned income",
  living_expense: "Living expense",
  mortgage: "Mortgage repayments",
  non_operating: "Non-operating",
  internal: "Internal (excluded)",
};

export const FLOW_TYPE_SHORT_LABELS: Record<FlowType, string> = {
  earned_income: "Earned",
  living_expense: "Living",
  mortgage: "Mortgage",
  non_operating: "Non-operating",
  internal: "Internal",
};

/** Tailwind classes for flow badges, keyed by flow type. */
export const FLOW_TYPE_BADGE_CLASSES: Record<FlowType, string> = {
  earned_income: "border-green-300 text-green-700 dark:border-green-800 dark:text-green-400",
  living_expense: "border-red-300 text-red-700 dark:border-red-800 dark:text-red-400",
  mortgage: "border-amber-300 text-amber-700 dark:border-amber-800 dark:text-amber-400",
  non_operating: "border-purple-300 text-purple-700 dark:border-purple-800 dark:text-purple-400",
  internal: "border-neutral-300 text-neutral-500 dark:border-neutral-700",
};

/**
 * Which transaction directions a category may hold. Categories should
 * not mix credits and debits: earned-income categories take credits,
 * living-expense and mortgage categories take debits. Refunds &
 * Credits is the credit-side living category. Non-operating transfers
 * and internal card repayments are two-sided by nature, and
 * Uncategorised is the holding bucket, so those accept both.
 */
export type CategoryDirection = "debit" | "credit" | "both";

export function allowedDirectionForCategory(name: string, flowType: FlowType): CategoryDirection {
  if (name === REFUNDS_CATEGORY) return "credit";
  if (name === UNCATEGORISED) return "both";
  switch (flowType) {
    case "earned_income":
      return "credit";
    case "living_expense":
    case "mortgage":
      return "debit";
    default:
      return "both";
  }
}

export function isDirectionAllowed(name: string, flowType: FlowType, isDebit: boolean): boolean {
  const allowed = allowedDirectionForCategory(name, flowType);
  if (allowed === "both") return true;
  return allowed === "debit" ? isDebit : !isDebit;
}

export function directionLabel(direction: CategoryDirection): string {
  return direction === "debit" ? "Debits only" : direction === "credit" ? "Credits only" : "Both directions";
}

export function isFlowType(value: unknown): value is FlowType {
  return typeof value === "string" && (FLOW_TYPES as readonly string[]).includes(value);
}

/** Parse the page-specific `flow` URL param; invalid/absent means "all". */
export function parseFlowTypeParam(value: string | string[] | undefined): FlowType | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return isFlowType(v) ? v : undefined;
}

const NON_OPERATING_EXACT = new Set<string>(OPERATING_EXCLUDED_CATEGORIES);

// Mortgage patterns are checked before earned/non-operating ones so that
// "Mortgage & Loan Payments" lands in mortgage. The exact non-operating
// set above is checked first, so "Internal & Loan Drawdowns" stays
// non-operating (a drawdown is not a repayment).
const MORTGAGE_PATTERNS = /mortgage|home loan|loan payment/i;
// Earned patterns are checked before non-operating ones so that e.g.
// "Rental & Investment Income" counts as earned (it is income), while
// "Super & Investments" (no income word) falls through to non-operating.
const EARNED_PATTERNS = /salary|wages|payroll|income|interest|dividend|tax refund|govt|government|pension|benefit/i;
// \bsuper\b (not bare "super") so "Groceries & Supermarkets" stays living.
const NON_OPERATING_PATTERNS = /transfer|investment|loan|drawdown|capital|family|superannuation|\bsuper\b|deposit/i;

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
  if (MORTGAGE_PATTERNS.test(trimmed)) return "mortgage";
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
  mortgage: FlowTotals;
  nonOperating: FlowTotals;
  internal: FlowTotals;
  /** earned net − living net (mortgage and non-operating excluded) */
  operatingSurplusCents: number;
  /** operatingSurplus / earned net; null when earned net <= 0 */
  savingsRate: number | null;
  /** earned − living − mortgage net + non-operating net (everything except internal) */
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
 * - mortgage net = debits − credits (net repayments out, like living)
 * - non-operating net = credits − debits (shown as in / out / net)
 * - internal net = credits − debits (reported only as an excluded figure)
 */
export function summarizeFlows(rows: FlowRow[]): FlowSummary {
  const earned = emptyTotals();
  const living = emptyTotals();
  const mortgage = emptyTotals();
  const nonOperating = emptyTotals();
  const internal = emptyTotals();
  const byFlow: Record<FlowType, FlowTotals> = {
    earned_income: earned,
    living_expense: living,
    mortgage,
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
  mortgage.netCents = mortgage.debitsCents - mortgage.creditsCents;
  nonOperating.netCents = nonOperating.creditsCents - nonOperating.debitsCents;
  internal.netCents = internal.creditsCents - internal.debitsCents;
  const operatingSurplusCents = earned.netCents - living.netCents;
  return {
    earned,
    living,
    mortgage,
    nonOperating,
    internal,
    operatingSurplusCents,
    savingsRate: earned.netCents > 0 ? operatingSurplusCents / earned.netCents : null,
    totalNetCents: operatingSurplusCents - mortgage.netCents + nonOperating.netCents,
    transactionCount: rows.length,
  };
}

/** Signed net for one category total, in its flow's natural direction. */
export function categoryNetCents(flowType: FlowType, creditsCents: number, debitsCents: number): number {
  return flowType === "living_expense" || flowType === "mortgage"
    ? debitsCents - creditsCents
    : creditsCents - debitsCents;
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
