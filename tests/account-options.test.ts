import { describe, expect, it } from "vitest";
import { isAccountSlug, sortAccountOptions } from "@/lib/account-options";

describe("isAccountSlug", () => {
  it("accepts kebab-case slugs including the newer cards", () => {
    for (const slug of ["offset", "credit-card", "28-degrees", "coles", "woolworths"]) {
      expect(isAccountSlug(slug)).toBe(true);
    }
  });

  it("rejects the reserved 'all', empties, and malformed values", () => {
    for (const slug of ["all", "", "ALL", "Joint Account", "a--b", "-x", "x-", "a_b", null, undefined]) {
      expect(isAccountSlug(slug)).toBe(false);
    }
  });
});

describe("sortAccountOptions", () => {
  it("puts transaction/offset accounts first, then cards by name", () => {
    const sorted = sortAccountOptions([
      { slug: "woolworths", name: "Woolworths Money Qantas Platinum Credit Card", kind: "credit-card" },
      { slug: "credit-card", name: "ANZ Credit Card", kind: "credit-card" },
      { slug: "offset", name: "Hopkin Offset", kind: "transaction" },
      { slug: "28-degrees", name: "28 Degrees MasterCard", kind: "credit-card" },
      { slug: "coles", name: "Coles No Annual Fee Platinum Mastercard", kind: "credit-card" },
    ]);
    expect(sorted.map((a) => a.slug)).toEqual(["offset", "28-degrees", "credit-card", "coles", "woolworths"]);
  });

  it("does not mutate the input", () => {
    const input = [
      { slug: "b", name: "B", kind: "credit-card" },
      { slug: "a", name: "A", kind: "transaction" },
    ];
    sortAccountOptions(input);
    expect(input.map((a) => a.slug)).toEqual(["b", "a"]);
  });
});
