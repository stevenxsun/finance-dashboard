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
