import { describe, expect, it } from "vitest";
import { balanceWarnings, coverageWarnings, suggestCategory, type RuleLike } from "@/lib/parsers/categorize";
import type { ParsedRow } from "@/lib/parsers/types";

const categories = ["Groceries & Supermarkets", "Employment Income", "Entertainment", "Uncategorised"];
const rules: RuleLike[] = [
  { accountSlug: "offset", merchantKey: "FAKE GROCER", categoryName: "Groceries & Supermarkets" },
];

function row(partial: Partial<ParsedRow>): ParsedRow {
  return {
    accountSlug: "offset",
    date: "2025-03-01",
    description: "Fake Grocer",
    merchant: "FAKE GROCER",
    amountCents: 1000,
    isDebit: true,
    balanceCents: null,
    csvCategory: null,
    raw: {},
    ...partial,
  };
}

describe("suggestCategory", () => {
  it("prefers exact merchant rule", () => {
    expect(suggestCategory(row({}), rules, categories)).toEqual({ category: "Groceries & Supermarkets", source: "rule" });
  });

  it("falls back to description-contains rule", () => {
    const r = row({ merchant: "SOMETHING ELSE", description: "EFTPOS FAKE GROCER STORE" });
    expect(suggestCategory(r, rules, categories).source).toBe("rule-contains");
  });

  it("uses CSV category when it matches an existing category", () => {
    const r = row({ merchant: "UNKNOWN MERCHANT", description: "Unknown", csvCategory: "entertainment" });
    expect(suggestCategory(r, [], categories)).toEqual({ category: "Entertainment", source: "csv" });
  });

  it("uses keyword rules", () => {
    const r = row({ merchant: "NETFLIX.COM", description: "NETFLIX.COM" });
    expect(suggestCategory(r, [], categories).source).toBe("keyword");
  });

  it("defaults to Uncategorised", () => {
    const r = row({ merchant: "MYSTERY SHOP", description: "Mystery" });
    expect(suggestCategory(r, [], categories)).toEqual({ category: "Uncategorised", source: "uncategorised" });
  });

  it("matches a pattern rule across reference-number variants", () => {
    const patternRules: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "TRANSFERREFERENCE", categoryName: "Entertainment", isPattern: true },
    ];
    const r = row({ merchant: "TRANSFERREFERENCE716018713", description: "TRANSFERREFERENCE716018713" });
    expect(suggestCategory(r, patternRules, categories)).toEqual({ category: "Entertainment", source: "rule-pattern" });
    const r2 = row({ merchant: "TRANSFERREFERENCE714031288", description: "TRANSFERREFERENCE714031288" });
    expect(suggestCategory(r2, patternRules, categories).source).toBe("rule-pattern");
  });

  it("prefers an exact rule over a pattern rule", () => {
    const both: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "TRANSFERREFERENCE", categoryName: "Entertainment", isPattern: true },
      { accountSlug: "offset", merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Groceries & Supermarkets" },
    ];
    const r = row({ merchant: "TRANSFERREFERENCE716018713", description: "TRANSFERREFERENCE716018713" });
    expect(suggestCategory(r, both, categories)).toEqual({ category: "Groceries & Supermarkets", source: "rule" });
  });

  it("does not apply pattern rules from another account", () => {
    const patternRules: RuleLike[] = [
      { accountSlug: "coles", merchantKey: "TRANSFERREFERENCE", categoryName: "Entertainment", isPattern: true },
    ];
    const r = row({ merchant: "TRANSFERREFERENCE716018713", description: "TRANSFERREFERENCE716018713" });
    expect(suggestCategory(r, patternRules, categories).source).toBe("uncategorised");
  });

  it("pattern rules do not leak into the description-contains step", () => {
    const patternRules: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "FAKE GROCER", categoryName: "Groceries & Supermarkets", isPattern: true },
    ];
    const r = row({ merchant: "SOMETHING ELSE", description: "EFTPOS FAKE GROCER STORE" });
    expect(suggestCategory(r, patternRules, categories).source).not.toBe("rule-contains");
  });
});

describe("balanceWarnings", () => {
  it("flags discontinuities", () => {
    const rows = [
      row({ date: "2025-03-01", amountCents: 1000, isDebit: true, balanceCents: 9000 }),
      row({ date: "2025-03-02", amountCents: 1000, isDebit: true, balanceCents: 7000 }),
    ];
    expect(balanceWarnings(rows).length).toBe(1);
  });

  it("is quiet when balances reconcile", () => {
    const rows = [
      row({ date: "2025-03-01", amountCents: 1000, isDebit: true, balanceCents: 9000 }),
      row({ date: "2025-03-02", amountCents: 500, isDebit: false, balanceCents: 9500 }),
    ];
    expect(balanceWarnings(rows)).toHaveLength(0);
  });
});

describe("coverageWarnings", () => {
  it("warns about large gaps", () => {
    const rows = [row({ date: "2025-09-01" })];
    const warnings = coverageWarnings(rows, { minDate: "2024-01-01", maxDate: "2025-01-01", count: 100 });
    expect(warnings.some((w) => w.includes("gap"))).toBe(true);
  });
});

describe("suggestCategory direction rule", () => {
  const flows = new Map<string, "earned_income" | "living_expense" | "non_operating">([
    ["Groceries & Supermarkets", "living_expense"],
    ["Salary & Work Income", "earned_income"],
    ["Capital & Family Transfers", "non_operating"],
  ]);

  it("skips a debit-only rule category for a credit row", () => {
    const r = row({ isDebit: false });
    expect(suggestCategory(r, rules, categories, flows)).toEqual({ category: "Uncategorised", source: "uncategorised" });
  });

  it("skips a credit-only rule category for a debit row", () => {
    const salaryRules: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "FAKE GROCER", categoryName: "Salary & Work Income" },
    ];
    expect(suggestCategory(row({}), salaryRules, categories, flows).source).toBe("uncategorised");
    expect(suggestCategory(row({ isDebit: false }), salaryRules, categories, flows)).toEqual({
      category: "Salary & Work Income",
      source: "rule",
    });
  });

  it("accepts both directions for non-operating categories", () => {
    const capRules: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "FAKE GROCER", categoryName: "Capital & Family Transfers" },
    ];
    expect(suggestCategory(row({}), capRules, categories, flows).source).toBe("rule");
    expect(suggestCategory(row({ isDebit: false }), capRules, categories, flows).source).toBe("rule");
  });

  it("resolves merged category names in rules", () => {
    const depRules: RuleLike[] = [
      { accountSlug: "offset", merchantKey: "FAKE GROCER", categoryName: "Deposits & Transfers In" },
    ];
    expect(suggestCategory(row({}), depRules, categories, flows)).toEqual({
      category: "Capital & Family Transfers",
      source: "rule",
    });
  });
});
