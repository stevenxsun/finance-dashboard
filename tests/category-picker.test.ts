import { describe, expect, it } from "vitest";
import {
  filterCategories,
  flattenGroups,
  groupCategories,
  isNewCategoryName,
  moveHighlight,
  type PickerCategory,
} from "@/lib/category-picker";

const CATS: PickerCategory[] = [
  { name: "Salary & Work Income", flowType: "earned_income" },
  { name: "Groceries & Supermarkets", flowType: "living_expense" },
  { name: "Dining & Takeaway", flowType: "living_expense" },
  { name: "Mortgage & Loan Payments", flowType: "mortgage" },
  { name: "Super & Investments", flowType: "non_operating" },
];

describe("filterCategories", () => {
  it("returns everything for an empty query", () => {
    expect(filterCategories(CATS, "")).toHaveLength(5);
    expect(filterCategories(CATS, "  ")).toHaveLength(5);
  });

  it("filters by case-insensitive substring", () => {
    expect(filterCategories(CATS, "groc").map((c) => c.name)).toEqual(["Groceries & Supermarkets"]);
    expect(filterCategories(CATS, "&").length).toBeGreaterThan(1);
  });
});

describe("groupCategories", () => {
  it("groups in canonical flow order with badges", () => {
    const groups = groupCategories(CATS);
    expect(groups.map((g) => g.flowType)).toEqual([
      "earned_income",
      "living_expense",
      "mortgage",
      "non_operating",
    ]);
    expect(groups[1].categories.map((c) => c.name)).toEqual([
      "Groceries & Supermarkets",
      "Dining & Takeaway",
    ]);
  });

  it("collapses to one group when no flow types are present", () => {
    const groups = groupCategories([{ name: "A" }, { name: "B" }]);
    expect(groups).toHaveLength(1);
    expect(groups[0].flowType).toBeNull();
  });

  it("flattenGroups preserves display order for keyboard navigation", () => {
    expect(flattenGroups(groupCategories(CATS))).toEqual([
      "Salary & Work Income",
      "Groceries & Supermarkets",
      "Dining & Takeaway",
      "Mortgage & Loan Payments",
      "Super & Investments",
    ]);
  });
});

describe("moveHighlight", () => {
  it("starts at the first/last option from none", () => {
    expect(moveHighlight(-1, 1, 5)).toBe(0);
    expect(moveHighlight(-1, -1, 5)).toBe(4);
  });

  it("wraps at both ends", () => {
    expect(moveHighlight(4, 1, 5)).toBe(0);
    expect(moveHighlight(0, -1, 5)).toBe(4);
    expect(moveHighlight(2, 1, 5)).toBe(3);
  });

  it("returns -1 when there are no options", () => {
    expect(moveHighlight(-1, 1, 0)).toBe(-1);
  });
});

describe("isNewCategoryName", () => {
  it("detects names that would create a category", () => {
    expect(isNewCategoryName(CATS, "Pet Care")).toBe(true);
    expect(isNewCategoryName(CATS, "groceries & supermarkets")).toBe(false);
    expect(isNewCategoryName(CATS, "  ")).toBe(false);
  });
});
