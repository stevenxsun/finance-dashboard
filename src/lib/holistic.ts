export const INTERNAL_CATEGORY = "Card Repayment (Internal)";
export const REFUNDS_CATEGORY = "Refunds & Credits";
export const UNCATEGORISED = "Uncategorised";

/**
 * Legacy constants. Aggregation now runs on categories.flow_type (see
 * flow-types.ts); these names remain for the seed/migration mapping, the
 * rename guard on system categories, and the legacy equivalence test.
 * Categories excluded in the old "Operating cashflow" mode:
 */
export const OPERATING_EXCLUDED_CATEGORIES = [
  "International Inflows",
  "Internal & Loan Drawdowns",
  "Deposits & Transfers In",
  "Capital & Family Transfers",
] as const;

export type HolisticRole = "INTERNAL" | "REFUND" | "SPEND" | "INCOME";

/**
 * Holistic classification from the original dashboard:
 * - 'Card Repayment (Internal)' -> INTERNAL (excluded from income and spend)
 * - 'Refunds & Credits' credit -> REFUND (offsets spend)
 * - debit -> SPEND
 * - other credit -> INCOME
 */
export function holisticRole(categoryName: string, isDebit: boolean): HolisticRole {
  if (categoryName === INTERNAL_CATEGORY) return "INTERNAL";
  if (!isDebit && categoryName === REFUNDS_CATEGORY) return "REFUND";
  if (isDebit) return "SPEND";
  return "INCOME";
}

export function isOperatingExcluded(categoryName: string): boolean {
  return (OPERATING_EXCLUDED_CATEGORIES as readonly string[]).includes(categoryName);
}
