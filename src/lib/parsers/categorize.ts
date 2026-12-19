import { allowedDirectionForCategory, defaultFlowTypeForCategoryName, resolveCategoryName } from "../flow-types";
import { UNCATEGORISED } from "../holistic";
import { merchantKey, normalizeMerchant } from "../merchant";
import { merchantPatternKey } from "../merchant-pattern";
import type { ParsedRow } from "./types";

export interface RuleLike {
  accountSlug: string;
  merchantKey: string;
  categoryName: string;
  /** Pattern rules key on the pattern key and cover reference-number variants. */
  isPattern?: boolean;
}

const KEYWORD_RULES: { keywords: string[]; category: string }[] = [
  { keywords: ["WOOLWORTHS", "COLES", "ALDI", "IGA", "SUPERMARKET"], category: "Groceries & Supermarkets" },
  { keywords: ["SALARY", "PAYROLL", "WAGES"], category: "Salary & Work Income" },
  { keywords: ["INTEREST"], category: "Bills, Utilities & Subscriptions" },
  { keywords: ["UBER", "DIDI", "TAXI"], category: "Transport, Fuel & Auto" },
  { keywords: ["NETFLIX", "SPOTIFY", "DISNEY", "YOUTUBE"], category: "Bills, Utilities & Subscriptions" },
];

/**
 * Auto-suggest a category for an uploaded row:
 * 1. exact merchant rule on the normalized merchant
 * 2. pattern merchant rule on the pattern key (reference-number variants)
 * 3. description-contains exact-rule match
 * 4. CSV category if it matches an existing category
 * 5. keyword rules
 * 6. 'Uncategorised'
 */
export function suggestCategory(
  row: Pick<ParsedRow, "accountSlug" | "merchant" | "description" | "csvCategory" | "isDebit">,
  rules: RuleLike[],
  existingCategories: string[],
  categoryFlows?: Map<string, import("../flow-types").FlowType>,
): { category: string; source: "rule" | "rule-pattern" | "rule-contains" | "csv" | "keyword" | "uncategorised" } {
  // Direction rule: a suggestion is only usable if the category
  // accepts this row's direction; otherwise fall through to the
  // next tier (a refund credit under a debit-only merchant rule
  // should not land in that category).
  const compatible = (categoryName: string): boolean => {
    const resolved = resolveCategoryName(categoryName);
    const flow = categoryFlows?.get(resolved) ?? defaultFlowTypeForCategoryName(resolved);
    const allowed = allowedDirectionForCategory(resolved, flow);
    return allowed === "both" || (allowed === "debit") === row.isDebit;
  };

  const key = merchantKey(row.merchant);
  const exact = rules.find((r) => r.accountSlug === row.accountSlug && !r.isPattern && r.merchantKey === key);
  if (exact && compatible(exact.categoryName)) return { category: resolveCategoryName(exact.categoryName), source: "rule" };

  const patternKey = merchantPatternKey(row.merchant);
  const pattern = rules.find((r) => r.accountSlug === row.accountSlug && r.isPattern && r.merchantKey === patternKey);
  if (pattern && compatible(pattern.categoryName)) return { category: resolveCategoryName(pattern.categoryName), source: "rule-pattern" };

  const normalizedDesc = normalizeMerchant(row.description);
  const contains = rules.find(
    (r) =>
      r.accountSlug === row.accountSlug && !r.isPattern && r.merchantKey.length >= 4 && normalizedDesc.includes(r.merchantKey),
  );
  if (contains && compatible(contains.categoryName)) return { category: resolveCategoryName(contains.categoryName), source: "rule-contains" };

  if (row.csvCategory) {
    const match = existingCategories.find((c) => c.toLowerCase() === row.csvCategory!.trim().toLowerCase());
    if (match && compatible(match)) return { category: match, source: "csv" };
  }

  const haystack = `${key} ${normalizedDesc}`;
  for (const rule of KEYWORD_RULES) {
    if (rule.keywords.some((k) => haystack.includes(k))) {
      const existing = existingCategories.find((c) => c.toLowerCase() === rule.category.toLowerCase());
      const category = existing ?? rule.category;
      if (compatible(category)) return { category, source: "keyword" };
    }
  }

  return { category: UNCATEGORISED, source: "uncategorised" };
}

/** Balance continuity warnings: consecutive rows (by date, file order) where balance movement != signed amount. */
export function balanceWarnings(rows: ParsedRow[]): string[] {
  const warnings: string[] = [];
  const withBalance = rows.filter((r) => r.balanceCents !== null);
  for (let i = 1; i < withBalance.length; i++) {
    const prev = withBalance[i - 1];
    const curr = withBalance[i];
    const expected = (prev.balanceCents as number) + (curr.isDebit ? -curr.amountCents : curr.amountCents);
    if (Math.abs(expected - (curr.balanceCents as number)) > 1) {
      warnings.push(
        `Balance discontinuity around ${curr.date} (${curr.description.slice(0, 60)}): expected balance movement does not match the stated balance. This can happen if rows are missing or out of order.`,
      );
      if (warnings.length >= 5) break;
    }
  }
  return warnings;
}

/** Date-gap warnings vs existing coverage. */
export function coverageWarnings(
  rows: ParsedRow[],
  existing: { minDate: string | null; maxDate: string | null; count: number },
): string[] {
  if (rows.length === 0) return [];
  const dates = rows.map((r) => r.date).sort();
  const warnings: string[] = [];
  if (existing.count === 0) {
    warnings.push("No existing transactions for this account yet — this import will establish its coverage.");
    return warnings;
  }
  if (existing.maxDate && dates[0] > existing.maxDate) {
    const gapDays = Math.round((Date.parse(dates[0]) - Date.parse(existing.maxDate)) / 86400000);
    if (gapDays > 45) {
      warnings.push(
        `Possible date gap: latest existing transaction is ${existing.maxDate}, this file starts ${dates[0]} (${gapDays} days later).`,
      );
    }
  }
  if (existing.minDate && dates[dates.length - 1] < existing.minDate) {
    warnings.push(`This file ends ${dates[dates.length - 1]}, before the earliest existing transaction ${existing.minDate}.`);
  }
  return warnings;
}
