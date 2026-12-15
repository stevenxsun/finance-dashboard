import { describe, expect, it } from "vitest";
import { merchantKey, normalizeMerchant } from "@/lib/merchant";

describe("normalizeMerchant", () => {
  it("strips EFTPOS prefix and trailing state", () => {
    expect(normalizeMerchant("EFTPOS Fake Grocer VIC")).toBe("FAKE GROCER");
  });

  it("strips VISA DEBIT prefix and store numbers", () => {
    expect(normalizeMerchant("VISA DEBIT Fake Hardware 1234 NSW")).toBe("FAKE HARDWARE");
  });

  it("collapses whitespace and uppercases", () => {
    expect(normalizeMerchant("  fake   cafe  ")).toBe("FAKE CAFE");
  });

  it("keeps merchant names with ampersands", () => {
    expect(normalizeMerchant("Fake Fish & Chips")).toBe("FAKE FISH & CHIPS");
  });

  it("is idempotent via merchantKey", () => {
    const once = merchantKey("EFTPOS Fake Grocer VIC");
    expect(merchantKey(once)).toBe(once);
  });

  it("does not strip meaningful trailing words", () => {
    expect(normalizeMerchant("Fake Pharmacy East")).toBe("FAKE PHARMACY EAST");
  });
});
