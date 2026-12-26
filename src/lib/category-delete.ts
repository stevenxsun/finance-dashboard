import { allowedDirectionForCategory, type FlowType } from "./flow-types";
import { INTERNAL_CATEGORY, REFUNDS_CATEGORY, UNCATEGORISED } from "./holistic";

/** Categories that can never be deleted (the app depends on them). */
export const PROTECTED_CATEGORIES = [UNCATEGORISED, INTERNAL_CATEGORY, REFUNDS_CATEGORY];

export function isProtectedCategory(name: string): boolean {
  return PROTECTED_CATEGORIES.includes(name);
}

/**
 * Validate a category delete-with-reassign request. Returns an error
 * message, or null when the delete may proceed.
 */
export function validateCategoryDelete(input: {
  categoryName: string;
  targetName: string;
  sameCategory: boolean;
}): string | null {
  if (input.sameCategory) return "Choose a different category to move transactions to.";
  if (isProtectedCategory(input.categoryName)) {
    return `"${input.categoryName}" is a system category and cannot be deleted.`;
  }
  return null;
}

/**
 * How many of the category's rows would break the direction rules if moved
 * to the target (credits into a debits-only category or vice versa).
 * Zero for both-direction targets such as Uncategorised.
 */
export function directionConflictCount(input: {
  targetName: string;
  targetFlowType: FlowType;
  debitCount: number;
  creditCount: number;
}): number {
  const allowed = allowedDirectionForCategory(input.targetName, input.targetFlowType);
  if (allowed === "both") return 0;
  return allowed === "debit" ? input.creditCount : input.debitCount;
}
