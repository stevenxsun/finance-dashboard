import { describe, expect, it } from "vitest";
import {
  allowedDirectionForCategory,
  categoryNetCents,
  defaultFlowTypeForCategoryName,
  isDirectionAllowed,
  legacyOperatingSummary,
  parseFlowTypeParam,
  resolveCategoryName,
  summarizeFlows,
  type FlowType,
} from "@/lib/flow-types";

// Every category in the seed data (22) plus Uncategorised.
const EXPECTED_MAPPING: Record<string, FlowType> = {
  "Groceries & Supermarkets": "living_expense",
  "Other Everyday Spend": "living_expense",
  "Deposits & Transfers In": "non_operating",
  "Capital & Family Transfers": "non_operating",
  "Dining & Takeaway": "living_expense",
  "Bills, Utilities & Subscriptions": "living_expense",
  "Salary & Work Income": "earned_income",
  "Shopping & Home": "living_expense",
  "Transport, Fuel & Auto": "living_expense",
  "Insurance, Tax & Charity": "living_expense",
  "Mortgage & Loan Payments": "mortgage",
  "Education & Kids": "living_expense",
  "Health & Medical": "living_expense",
  "Card Repayment (Internal)": "internal",
  "Super & Investments": "non_operating",
  "Entertainment & Recreation": "living_expense",
  "Rental & Investment Income": "earned_income",
  "Travel & Holidays": "living_expense",
  "Refunds & Credits": "living_expense",
  "International Inflows": "non_operating",
  "Tax Refund & Govt Credits": "earned_income",
  "Internal & Loan Drawdowns": "non_operating",
  Uncategorised: "living_expense",
};

describe("defaultFlowTypeForCategoryName", () => {
  it("maps every seed category as expected", () => {
    for (const [name, expected] of Object.entries(EXPECTED_MAPPING)) {
      expect(defaultFlowTypeForCategoryName(name), name).toBe(expected);
    }
  });

  it("defaults unknown categories to living_expense", () => {
    expect(defaultFlowTypeForCategoryName("Pet Care")).toBe("living_expense");
    expect(defaultFlowTypeForCategoryName("Brokerage Transfer")).toBe("non_operating");
    expect(defaultFlowTypeForCategoryName("Dividend Income")).toBe("earned_income");
  });

  it("maps mortgage/loan-payment names to mortgage, drawdowns stay non-operating", () => {
    expect(defaultFlowTypeForCategoryName("Home Loan Payments")).toBe("mortgage");
    expect(defaultFlowTypeForCategoryName("Loan Payments")).toBe("mortgage");
    expect(defaultFlowTypeForCategoryName("Mortgage Interest")).toBe("mortgage");
    expect(defaultFlowTypeForCategoryName("Internal & Loan Drawdowns")).toBe("non_operating");
    expect(defaultFlowTypeForCategoryName("Groceries & Supermarkets")).toBe("living_expense");
  });
});

describe("summarizeFlows", () => {
  it("separates earned, living, mortgage, non-operating and internal in both directions", () => {
    const s = summarizeFlows([
      { flowType: "earned_income", isDebit: false, amountCents: 100000 },
      { flowType: "earned_income", isDebit: true, amountCents: 5000 },
      { flowType: "living_expense", isDebit: true, amountCents: 30000 },
      { flowType: "living_expense", isDebit: false, amountCents: 2000 },
      { flowType: "mortgage", isDebit: true, amountCents: 40000 },
      { flowType: "mortgage", isDebit: false, amountCents: 3000 },
      { flowType: "non_operating", isDebit: false, amountCents: 50000 },
      { flowType: "non_operating", isDebit: true, amountCents: 70000 },
      { flowType: "internal", isDebit: true, amountCents: 12000 },
      { flowType: "internal", isDebit: false, amountCents: 12000 },
    ]);
    expect(s.earned.netCents).toBe(95000);
    expect(s.living.netCents).toBe(28000);
    // Mortgage nets like living (debits − credits) but stays out of the
    // operating surplus and out of non-operating.
    expect(s.mortgage.debitsCents).toBe(40000);
    expect(s.mortgage.creditsCents).toBe(3000);
    expect(s.mortgage.netCents).toBe(37000);
    expect(s.mortgage.count).toBe(2);
    expect(s.nonOperating.creditsCents).toBe(50000);
    expect(s.nonOperating.debitsCents).toBe(70000);
    expect(s.nonOperating.netCents).toBe(-20000);
    expect(s.operatingSurplusCents).toBe(67000);
    expect(s.savingsRate).toBeCloseTo(67000 / 95000);
    // Total net includes the mortgage outflow: 67000 − 37000 − 20000.
    expect(s.totalNetCents).toBe(10000);
    expect(s.transactionCount).toBe(10);
  });

  it("mortgage-only rows leave the operating surplus untouched", () => {
    const s = summarizeFlows([{ flowType: "mortgage", isDebit: true, amountCents: 250000 }]);
    expect(s.operatingSurplusCents).toBe(0);
    expect(s.mortgage.netCents).toBe(250000);
    expect(s.totalNetCents).toBe(-250000);
  });

  it("guards the savings rate when earned is zero or negative", () => {
    expect(summarizeFlows([{ flowType: "living_expense", isDebit: true, amountCents: 100 }]).savingsRate).toBeNull();
    expect(
      summarizeFlows([{ flowType: "earned_income", isDebit: true, amountCents: 100 }]).savingsRate,
    ).toBeNull();
  });
});

describe("operating equivalence with the legacy hardcoded exclusion", () => {
  // Fixture covering all four flow types and both directions. Flow types
  // come from the same mapping the migration backfills; the non-operating
  // category used here is one of the four the legacy mode excluded, so the
  // two calculations must agree on the operating total.
  const fixture = [
    { categoryName: "Salary & Work Income", isDebit: false, amountCents: 500000, isInternal: false },
    { categoryName: "Salary & Work Income", isDebit: true, amountCents: 10000, isInternal: false },
    { categoryName: "Groceries & Supermarkets", isDebit: true, amountCents: 80000, isInternal: false },
    { categoryName: "Groceries & Supermarkets", isDebit: false, amountCents: 3000, isInternal: false },
    { categoryName: "Refunds & Credits", isDebit: false, amountCents: 5000, isInternal: false },
    { categoryName: "Deposits & Transfers In", isDebit: false, amountCents: 200000, isInternal: false },
    { categoryName: "Deposits & Transfers In", isDebit: true, amountCents: 150000, isInternal: false },
    { categoryName: "Card Repayment (Internal)", isDebit: true, amountCents: 40000, isInternal: true },
    { categoryName: "Card Repayment (Internal)", isDebit: false, amountCents: 40000, isInternal: true },
  ];

  it("flow-based operating surplus equals the legacy operating net", () => {
    const legacy = legacyOperatingSummary(fixture);
    const flows = summarizeFlows(
      fixture.map((r) => ({
        flowType: defaultFlowTypeForCategoryName(r.categoryName),
        isDebit: r.isDebit,
        amountCents: r.amountCents,
      })),
    );
    expect(flows.operatingSurplusCents).toBe(legacy.netCents);
    // The split intentionally differs: the legacy "income" included living
    // credits (the $30 groceries credit), while earned income excludes them
    // and they offset living spend instead. The total is unchanged.
    expect(legacy.incomeCents).toBe(flows.earned.netCents + 3000 + 10000);
    expect(legacy.spendNetCents).toBe(flows.living.netCents + 3000 + 10000);
  });
});

describe("categoryNetCents", () => {
  it("uses each flow's natural direction", () => {
    expect(categoryNetCents("earned_income", 1000, 200)).toBe(800);
    expect(categoryNetCents("living_expense", 1000, 200)).toBe(-800);
    expect(categoryNetCents("mortgage", 1000, 200)).toBe(-800);
    expect(categoryNetCents("non_operating", 1000, 200)).toBe(800);
    expect(categoryNetCents("internal", 1000, 200)).toBe(800);
  });
});

describe("parseFlowTypeParam", () => {
  it("accepts valid flow types and rejects anything else", () => {
    expect(parseFlowTypeParam("earned_income")).toBe("earned_income");
    expect(parseFlowTypeParam("mortgage")).toBe("mortgage");
    expect(parseFlowTypeParam(["non_operating"])).toBe("non_operating");
    expect(parseFlowTypeParam("bogus")).toBeUndefined();
    expect(parseFlowTypeParam(undefined)).toBeUndefined();
    expect(parseFlowTypeParam("")).toBeUndefined();
  });
});

describe("category direction rules", () => {
  it("earned categories take credits only", () => {
    expect(allowedDirectionForCategory("Salary & Work Income", "earned_income")).toBe("credit");
    expect(isDirectionAllowed("Salary & Work Income", "earned_income", false)).toBe(true);
    expect(isDirectionAllowed("Salary & Work Income", "earned_income", true)).toBe(false);
  });

  it("living and mortgage categories take debits only", () => {
    expect(allowedDirectionForCategory("Groceries & Supermarkets", "living_expense")).toBe("debit");
    expect(isDirectionAllowed("Groceries & Supermarkets", "living_expense", true)).toBe(true);
    expect(isDirectionAllowed("Groceries & Supermarkets", "living_expense", false)).toBe(false);
    expect(allowedDirectionForCategory("Mortgage & Loan Payments", "mortgage")).toBe("debit");
  });

  it("Refunds & Credits is the credit-side living category", () => {
    expect(allowedDirectionForCategory("Refunds & Credits", "living_expense")).toBe("credit");
    expect(isDirectionAllowed("Refunds & Credits", "living_expense", false)).toBe(true);
    expect(isDirectionAllowed("Refunds & Credits", "living_expense", true)).toBe(false);
  });

  it("non-operating, internal and Uncategorised accept both", () => {
    expect(allowedDirectionForCategory("Capital & Family Transfers", "non_operating")).toBe("both");
    expect(allowedDirectionForCategory("Card Repayment (Internal)", "internal")).toBe("both");
    expect(allowedDirectionForCategory("Uncategorised", "living_expense")).toBe("both");
  });

  it("resolves merged category names to the survivor", () => {
    expect(resolveCategoryName("Deposits & Transfers In")).toBe("Capital & Family Transfers");
    expect(resolveCategoryName("Groceries & Supermarkets")).toBe("Groceries & Supermarkets");
  });
});
