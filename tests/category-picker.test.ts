import { describe, expect, it } from "vitest";
import {
  filterByDirection,
  filterCategories,
  flattenGroups,
  groupCategories,
  isNewCategoryName,
  moveHighlight,
  scrollTopToReveal,
  shouldCloseOnScroll,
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

describe("shouldCloseOnScroll", () => {
  it("never closes for scrolls inside the popover list", () => {
    expect(shouldCloseOnScroll(true)).toBe(false);
  });

  it("closes for page/container scrolls outside the popover", () => {
    expect(shouldCloseOnScroll(false)).toBe(true);
  });
});

describe("scrollTopToReveal", () => {
  it("leaves scrollTop unchanged when the item is fully visible", () => {
    expect(scrollTopToReveal(100, 288, 150, 30)).toBe(100);
    expect(scrollTopToReveal(0, 288, 0, 30)).toBe(0);
    expect(scrollTopToReveal(0, 288, 258, 30)).toBe(0); // bottom edge exactly visible
  });

  it("scrolls up to the item top when it is above the viewport", () => {
    expect(scrollTopToReveal(100, 288, 40, 30)).toBe(40);
  });

  it("scrolls down just enough when the item is below the viewport", () => {
    expect(scrollTopToReveal(0, 288, 300, 30)).toBe(42); // 300 + 30 - 288
    expect(scrollTopToReveal(100, 288, 380, 30)).toBe(122);
  });
});

describe("isNewCategoryName", () => {
  it("detects names that would create a category", () => {
    expect(isNewCategoryName(CATS, "Pet Care")).toBe(true);
    expect(isNewCategoryName(CATS, "groceries & supermarkets")).toBe(false);
    expect(isNewCategoryName(CATS, "  ")).toBe(false);
  });
});

describe("filterByDirection", () => {
  const cats: PickerCategory[] = [
    { name: "Salary & Work Income", flowType: "earned_income" },
    { name: "Groceries & Supermarkets", flowType: "living_expense" },
    { name: "Refunds & Credits", flowType: "living_expense" },
    { name: "Capital & Family Transfers", flowType: "non_operating" },
    { name: "Uncategorised", flowType: "living_expense" },
    { name: "No Flow" },
  ];

  it("keeps debit-accepting categories for a debit", () => {
    expect(filterByDirection(cats, "debit").map((c) => c.name)).toEqual([
      "Groceries & Supermarkets",
      "Capital & Family Transfers",
      "Uncategorised",
      "No Flow",
    ]);
  });

  it("keeps credit-accepting categories for a credit", () => {
    expect(filterByDirection(cats, "credit").map((c) => c.name)).toEqual([
      "Salary & Work Income",
      "Refunds & Credits",
      "Capital & Family Transfers",
      "Uncategorised",
      "No Flow",
    ]);
  });

  it("returns everything when no direction is given", () => {
    expect(filterByDirection(cats, undefined)).toHaveLength(cats.length);
  });
});
