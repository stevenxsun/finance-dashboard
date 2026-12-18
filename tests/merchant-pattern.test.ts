import { describe, expect, it } from "vitest";
import { merchantKey } from "@/lib/merchant";
import {
  exactRuleMatchesPattern,
  isUsablePatternKey,
  matchesPatternScope,
  merchantPatternKey,
  planMerchantRuleRestore,
  ruleForMerchantEdit,
} from "@/lib/merchant-pattern";

describe("merchantPatternKey", () => {
  it("strips glued reference numbers", () => {
    expect(merchantPatternKey("TRANSFERREFERENCE716018713")).toBe("TRANSFERREFERENCE");
    expect(merchantPatternKey("TRANSFERREFERENCE714031288")).toBe("TRANSFERREFERENCE");
  });

  it("strips long references and folds OCR zeros in Goodstart variants", () => {
    expect(merchantPatternKey("PAYMENT TOG00DSTARTMCKINN201518480759")).toBe("TOGOODSTARTMCKINN");
    expect(merchantPatternKey("G00DSTART")).toBe("GOODSTART");
    expect(merchantPatternKey("GOODSTART")).toBe("GOODSTART");
    expect(merchantPatternKey("G00DSTART")).toBe(merchantPatternKey("GOODSTART"));
  });

  it("strips embedded dates in AU and US formats", () => {
    expect(merchantPatternKey("PAY/SALARY FROM WILSON PRIDE PAY FOR 7/16/2015")).toBe(
      "PAY SALARY FROM WILSON PRIDE PAY FOR",
    );
    expect(merchantPatternKey("SALARY 15/11/2026 ACME")).toBe("SALARY ACME");
    expect(merchantPatternKey("SALARY 2026-11-15 ACME")).toBe("SALARY ACME");
  });

  it("strips card suffixes and store numbers from card rows", () => {
    expect(merchantPatternKey("15/11/2026 8330 WOOLWORTHS/1239 NEPEAN HW CHELTENHAM")).toBe(
      "WOOLWORTHS NEPEAN HW CHELTENHAM",
    );
    expect(merchantPatternKey("COLES 0595")).toBe("COLES");
    expect(merchantPatternKey("COLES 0595 BENTLEIGH")).toBe("COLES BENTLEIGH");
  });

  it("keeps short digit runs so names like 7-ELEVEN survive", () => {
    expect(merchantPatternKey("7-ELEVEN")).toBe("7 ELEVEN");
    expect(merchantPatternKey("STAGE 2")).toBe("STAGE");
  });

  it("falls back to the exact key for digit-only merchants (cheques)", () => {
    expect(merchantPatternKey("001002")).toBe("001002");
    expect(merchantPatternKey("001002")).toBe(merchantKey("001002"));
    expect(isUsablePatternKey(merchantPatternKey("001002"))).toBe(false);
  });

  it("does not fold zeros next to digits (real address numbers)", () => {
    expect(merchantPatternKey("CARDENTRYAT600BOURKESTBRANCH")).toBe("CARDENTRYAT600BOURKESTBRANCH");
  });

  it("is idempotent", () => {
    for (const sample of [
      "TRANSFERREFERENCE716018713",
      "PAYMENT TOG00DSTARTMCKINN201518480759",
      "15/11/2026 8330 WOOLWORTHS/1239 NEPEAN HW CHELTENHAM",
      "7-ELEVEN",
      "001002",
    ]) {
      const once = merchantPatternKey(sample);
      expect(merchantPatternKey(once)).toBe(once);
    }
  });

  it("groups reference variants under one pattern", () => {
    expect(matchesPatternScope("TRANSFERREFERENCE716018713", "TRANSFERREFERENCE")).toBe(true);
    expect(matchesPatternScope("TRANSFERREFERENCE714031288", "TRANSFERREFERENCE")).toBe(true);
    expect(matchesPatternScope("TRANSFER FROM AFSH NOM", "TRANSFERREFERENCE")).toBe(false);
  });
});

describe("ruleForMerchantEdit", () => {
  it("upserts a pattern rule for merchants with references", () => {
    expect(ruleForMerchantEdit("TRANSFERREFERENCE716018713")).toEqual({ key: "TRANSFERREFERENCE", isPattern: true });
  });

  it("upserts a pattern rule for plain merchants so variants are covered", () => {
    expect(ruleForMerchantEdit("WOOLWORTHS")).toEqual({ key: "WOOLWORTHS", isPattern: true });
  });

  it("upserts an exact rule for digit-only merchants", () => {
    expect(ruleForMerchantEdit("001002")).toEqual({ key: "001002", isPattern: false });
  });
});

describe("exactRuleMatchesPattern", () => {
  it("matches exact keys belonging to the pattern", () => {
    expect(exactRuleMatchesPattern("TRANSFERREFERENCE716018713", "TRANSFERREFERENCE")).toBe(true);
    expect(exactRuleMatchesPattern("WOOLWORTHS 1239", "WOOLWORTHS")).toBe(true);
    expect(exactRuleMatchesPattern("COLES", "WOOLWORTHS")).toBe(false);
  });
});

describe("planMerchantRuleRestore", () => {
  it("restores the pattern rule when the group shares one previous category", () => {
    const plan = planMerchantRuleRestore([
      { accountId: "a1", merchant: "TRANSFERREFERENCE716018713", prevCategoryId: "cat-uncat" },
      { accountId: "a1", merchant: "TRANSFERREFERENCE714031288", prevCategoryId: "cat-uncat" },
    ]);
    expect(plan).toEqual([
      { accountId: "a1", key: "TRANSFERREFERENCE", isPattern: true, action: "set", categoryId: "cat-uncat" },
    ]);
  });

  it("deletes the pattern rule when previous categories differ", () => {
    const plan = planMerchantRuleRestore([
      { accountId: "a1", merchant: "TRANSFERREFERENCE716018713", prevCategoryId: "cat-a" },
      { accountId: "a1", merchant: "TRANSFERREFERENCE714031288", prevCategoryId: "cat-b" },
    ]);
    expect(plan).toEqual([{ accountId: "a1", key: "TRANSFERREFERENCE", isPattern: true, action: "delete" }]);
  });

  it("plans per account for cross-account review edits", () => {
    const plan = planMerchantRuleRestore([
      { accountId: "a1", merchant: "WOOLWORTHS 1239", prevCategoryId: "cat-uncat" },
      { accountId: "a2", merchant: "WOOLWORTHS 5678", prevCategoryId: "cat-uncat" },
    ]);
    expect(plan).toHaveLength(2);
    expect(plan.every((p) => p.key === "WOOLWORTHS" && p.isPattern && p.action === "set")).toBe(true);
  });

  it("restores an exact rule for digit-only merchants", () => {
    const plan = planMerchantRuleRestore([{ accountId: "a1", merchant: "001002", prevCategoryId: "cat-a" }]);
    expect(plan).toEqual([{ accountId: "a1", key: "001002", isPattern: false, action: "set", categoryId: "cat-a" }]);
  });
});
