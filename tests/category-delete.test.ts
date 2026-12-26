import { describe, expect, it } from "vitest";
import { directionConflictCount, isProtectedCategory, validateCategoryDelete } from "@/lib/category-delete";

describe("validateCategoryDelete", () => {
  it("allows deleting a normal category into another", () => {
    expect(validateCategoryDelete({ categoryName: "Groceries & Supermarkets", targetName: "Uncategorised", sameCategory: false })).toBeNull();
  });
  it("protects system categories", () => {
    for (const name of ["Uncategorised", "Card Repayment (Internal)", "Refunds & Credits"]) {
      expect(isProtectedCategory(name)).toBe(true);
      expect(validateCategoryDelete({ categoryName: name, targetName: "Other Everyday Spend", sameCategory: false })).toMatch(/cannot be deleted/);
    }
  });
  it("rejects reassigning to itself", () => {
    expect(validateCategoryDelete({ categoryName: "Dining & Takeaway", targetName: "Dining & Takeaway", sameCategory: true })).toMatch(/different category/);
  });
});

describe("directionConflictCount", () => {
  it("counts credits moving into a debits-only category", () => {
    expect(directionConflictCount({ targetName: "Groceries & Supermarkets", targetFlowType: "living_expense", debitCount: 10, creditCount: 3 })).toBe(3);
  });
  it("counts debits moving into a credits-only category", () => {
    expect(directionConflictCount({ targetName: "Salary & Work Income", targetFlowType: "earned_income", debitCount: 2, creditCount: 9 })).toBe(2);
    expect(directionConflictCount({ targetName: "Refunds & Credits", targetFlowType: "living_expense", debitCount: 5, creditCount: 9 })).toBe(5);
  });
  it("is zero for both-direction targets", () => {
    expect(directionConflictCount({ targetName: "Uncategorised", targetFlowType: "living_expense", debitCount: 10, creditCount: 3 })).toBe(0);
    expect(directionConflictCount({ targetName: "Capital & Family Transfers", targetFlowType: "non_operating", debitCount: 10, creditCount: 3 })).toBe(0);
  });
});
