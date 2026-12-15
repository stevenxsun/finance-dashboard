export const INTERNAL_CATEGORY = "Card Repayment (Internal)";
export const REFUNDS_CATEGORY = "Refunds & Credits";
export const UNCATEGORISED = "Uncategorised";

/** Categories excluded in "Operating cashflow" mode. */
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
