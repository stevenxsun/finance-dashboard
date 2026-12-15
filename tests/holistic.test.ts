import { describe, expect, it } from "vitest";
import { holisticRole, isOperatingExcluded } from "@/lib/holistic";

describe("holisticRole", () => {
  it("classifies card repayments as internal regardless of direction", () => {
    expect(holisticRole("Card Repayment (Internal)", true)).toBe("INTERNAL");
    expect(holisticRole("Card Repayment (Internal)", false)).toBe("INTERNAL");
  });

  it("classifies refunds credits as REFUND", () => {
    expect(holisticRole("Refunds & Credits", false)).toBe("REFUND");
  });

  it("classifies debits as SPEND and other credits as INCOME", () => {
    expect(holisticRole("Groceries & Supermarkets", true)).toBe("SPEND");
    expect(holisticRole("Employment Income", false)).toBe("INCOME");
  });
});

describe("isOperatingExcluded", () => {
  it("excludes capital/transfer categories in operating mode", () => {
    expect(isOperatingExcluded("International Inflows")).toBe(true);
    expect(isOperatingExcluded("Groceries & Supermarkets")).toBe(false);
  });
});
