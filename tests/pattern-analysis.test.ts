import { describe, expect, it } from "vitest";
import { analysePatternCoverage, planRuleConsolidation, type RuleRow, type TxAggRow } from "@/lib/pattern-analysis";

const rule = (partial: Partial<RuleRow>): RuleRow => ({
  accountSlug: "offset",
  merchantKey: "FAKE GROCER",
  isPattern: false,
  categoryName: "Groceries & Supermarkets",
  ...partial,
});

describe("planRuleConsolidation", () => {
  it("collapses agreeing exact rules into one pattern rule", () => {
    const plan = planRuleConsolidation([
      rule({ merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Deposits & Transfers In" }),
      rule({ merchantKey: "TRANSFERREFERENCE714031288", categoryName: "Deposits & Transfers In" }),
      rule({ merchantKey: "TRANSFERREFERENCE714010410", categoryName: "Deposits & Transfers In" }),
    ]);
    expect(plan.proposals).toEqual([
      {
        accountSlug: "offset",
        patternKey: "TRANSFERREFERENCE",
        categoryName: "Deposits & Transfers In",
        replaces: ["TRANSFERREFERENCE714010410", "TRANSFERREFERENCE714031288", "TRANSFERREFERENCE716018713"],
        existingPatternRule: false,
      },
    ]);
    expect(plan.replacedExactRules).toBe(3);
    expect(plan.conflicts).toEqual([]);
  });

  it("reports conflicts and keeps their exact rules", () => {
    const plan = planRuleConsolidation([
      rule({ merchantKey: "WOOLWORTHS 1239", categoryName: "Groceries & Supermarkets" }),
      rule({ merchantKey: "WOOLWORTHS 5678", categoryName: "Shopping & Home" }),
    ]);
    // Both exact keys normalise to WOOLWORTHS already; use distinct patterns instead.
    expect(plan.proposals).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0].patternKey).toBe("WOOLWORTHS");
    expect(plan.conflicts[0].byCategory.map((b) => b.categoryName).sort()).toEqual([
      "Groceries & Supermarkets",
      "Shopping & Home",
    ]);
  });

  it("leaves digit-only merchants unchanged", () => {
    const plan = planRuleConsolidation([rule({ merchantKey: "001002", categoryName: "Capital & Family Transfers" })]);
    expect(plan.proposals).toEqual([]);
    expect(plan.unchangedExactRules).toBe(1);
  });

  it("absorbs exact rules into an agreeing existing pattern rule", () => {
    const plan = planRuleConsolidation([
      rule({ merchantKey: "TRANSFERREFERENCE", isPattern: true, categoryName: "Deposits & Transfers In" }),
      rule({ merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Deposits & Transfers In" }),
    ]);
    expect(plan.proposals).toEqual([
      {
        accountSlug: "offset",
        patternKey: "TRANSFERREFERENCE",
        categoryName: "Deposits & Transfers In",
        replaces: ["TRANSFERREFERENCE716018713"],
        existingPatternRule: true,
      },
    ]);
  });

  it("flags disagreement with an existing pattern rule as a conflict", () => {
    const plan = planRuleConsolidation([
      rule({ merchantKey: "TRANSFERREFERENCE", isPattern: true, categoryName: "Deposits & Transfers In" }),
      rule({ merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Capital & Family Transfers" }),
    ]);
    expect(plan.proposals).toEqual([]);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0].byCategory.find((b) => b.categoryName === "Deposits & Transfers In")?.ruleKeys).toEqual([
      "(pattern rule)",
    ]);
  });

  it("keeps accounts separate", () => {
    const plan = planRuleConsolidation([
      rule({ merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Deposits & Transfers In" }),
      rule({ accountSlug: "coles", merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Capital & Family Transfers" }),
    ]);
    expect(plan.proposals).toHaveLength(2);
    expect(plan.conflicts).toEqual([]);
  });
});

describe("analysePatternCoverage", () => {
  const tx = (partial: Partial<TxAggRow>): TxAggRow => ({
    accountSlug: "offset",
    merchant: "FAKE GROCER",
    categoryName: "Uncategorised",
    count: 1,
    debitCents: 1000,
    creditCents: 0,
    ...partial,
  });

  it("counts distinct merchants vs patterns and coverage by source", () => {
    const rules: RuleRow[] = [
      rule({ merchantKey: "TRANSFERREFERENCE716018713", categoryName: "Deposits & Transfers In" }),
      rule({ merchantKey: "TRANSFERREFERENCE714031288", categoryName: "Deposits & Transfers In" }),
    ];
    const plan = planRuleConsolidation(rules);
    const coverage = analysePatternCoverage({
      rules,
      plan,
      transactions: [
        // Covered by the consolidated pattern rule.
        tx({ merchant: "TRANSFERREFERENCE999999999", count: 3, debitCents: 0, creditCents: 5000 }),
        // Covered by pattern evidence (categorised Goodstart variants).
        tx({ merchant: "PAYMENT TOG00DSTARTMCKINN201718480222", count: 2, debitCents: 46091 }),
        tx({ merchant: "PAYMENT TOG00DSTARTMCKINN201518480759", categoryName: "Education & Kids", count: 5, debitCents: 200000 }),
        // Nothing reaches this one.
        tx({ merchant: "MYSTERY MERCHANT", count: 4, debitCents: 700 }),
      ],
    });
    expect(coverage.distinctExactMerchants).toBe(4);
    expect(coverage.distinctPatternKeys).toBe(3);
    expect(coverage.uncategorisedRows).toBe(9);
    expect(coverage.byPatternRule.rows).toBe(3);
    expect(coverage.byPatternRule.byCategory["Deposits & Transfers In"]).toEqual({ rows: 3, absCents: 5000 });
    expect(coverage.byPatternEvidence.rows).toBe(2);
    expect(coverage.byPatternEvidence.byCategory["Education & Kids"]).toEqual({ rows: 2, absCents: 46091 });
    expect(coverage.remaining.rows).toBe(4);
  });

  it("does not propose from tied pattern evidence", () => {
    const coverage = analysePatternCoverage({
      rules: [],
      plan: planRuleConsolidation([]),
      transactions: [
        tx({ merchant: "TRANSFERREFERENCE716018713", count: 1 }),
        tx({ merchant: "TRANSFERREFERENCE714031288", categoryName: "Deposits & Transfers In", count: 2 }),
        tx({ merchant: "TRANSFERREFERENCE714010410", categoryName: "Capital & Family Transfers", count: 2 }),
      ],
    });
    expect(coverage.byPatternEvidence.rows).toBe(0);
    expect(coverage.remaining.rows).toBe(1);
  });
});
