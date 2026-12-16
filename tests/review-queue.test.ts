import { describe, expect, it } from "vitest";
import {
  attachSuggestions,
  buildEvidence,
  groupUncategorised,
  queueTotals,
  reviewProgress,
  sortQueue,
  suggestForMerchant,
  type ReviewTxRow,
} from "@/lib/review-queue";

function tx(partial: Partial<ReviewTxRow>): ReviewTxRow {
  return {
    id: Math.random().toString(36).slice(2),
    date: "2025-03-01",
    description: "Fake purchase",
    merchant: "FAKE GROCER",
    amountCents: 1000,
    isDebit: true,
    accountId: "acct-1",
    accountSlug: "offset",
    accountName: "Hopkin Offset",
    hasSingleOverride: false,
    ...partial,
  };
}

describe("groupUncategorised", () => {
  it("groups by normalised merchant key across accounts and raw variants", () => {
    const items = groupUncategorised([
      tx({ merchant: "FAKE GROCER VIC", amountCents: 2000 }),
      tx({ merchant: "EFTPOS FAKE GROCER", amountCents: 500, isDebit: false }),
      tx({
        merchant: "FAKE GROCER",
        amountCents: 3000,
        accountId: "acct-2",
        accountSlug: "coles",
        accountName: "Coles",
        date: "2025-04-01",
      }),
      tx({ merchant: "OTHER SHOP", amountCents: 100 }),
    ]);
    expect(items).toHaveLength(2);
    const grocer = items.find((i) => i.key === "FAKE GROCER")!;
    expect(grocer.count).toBe(3);
    expect(grocer.debitCents).toBe(5000);
    expect(grocer.creditCents).toBe(500);
    expect(grocer.absCents).toBe(5500);
    expect(grocer.minDate).toBe("2025-03-01");
    expect(grocer.maxDate).toBe("2025-04-01");
    expect(grocer.accounts.map((a) => a.slug).sort()).toEqual(["coles", "offset"]);
    expect(grocer.samples[0].date).toBe("2025-04-01");
  });

  it("counts single-override rows and caps preview at 10", () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      tx({ date: `2025-03-${String(i + 1).padStart(2, "0")}`, hasSingleOverride: i < 2 }),
    );
    const [item] = groupUncategorised(rows);
    expect(item.count).toBe(12);
    expect(item.overrideCount).toBe(2);
    expect(item.preview).toHaveLength(10);
    expect(item.samples).toHaveLength(3);
    expect(item.preview[0].date).toBe("2025-03-12");
  });

  it("picks the most common raw merchant as display name", () => {
    const items = groupUncategorised([
      tx({ merchant: "FAKE GROCER VIC" }),
      tx({ merchant: "FAKE GROCER VIC" }),
      tx({ merchant: "FAKE GROCER" }),
    ]);
    expect(items[0].displayName).toBe("FAKE GROCER VIC");
  });
});

describe("sortQueue", () => {
  const items = groupUncategorised([
    tx({ merchant: "BIG SPEND", amountCents: 90000, date: "2024-01-01" }),
    tx({ merchant: "MANY SMALL", amountCents: 100, date: "2025-01-01" }),
    tx({ merchant: "MANY SMALL", amountCents: 100, date: "2025-02-01" }),
    tx({ merchant: "MANY SMALL", amountCents: 100, date: "2025-03-01" }),
    tx({ merchant: "RECENT ONE", amountCents: 5000, date: "2026-01-01" }),
  ]);

  it("defaults to biggest dollars first", () => {
    expect(sortQueue(items, "amount").map((i) => i.displayName)).toEqual(["BIG SPEND", "RECENT ONE", "MANY SMALL"]);
  });

  it("sorts by count", () => {
    expect(sortQueue(items, "count").map((i) => i.displayName)).toEqual(["MANY SMALL", "BIG SPEND", "RECENT ONE"]);
  });

  it("sorts by most recent activity", () => {
    expect(sortQueue(items, "recent").map((i) => i.displayName)).toEqual(["RECENT ONE", "MANY SMALL", "BIG SPEND"]);
  });

  it("does not mutate the input", () => {
    const before = items.map((i) => i.key);
    sortQueue(items, "count");
    expect(items.map((i) => i.key)).toEqual(before);
  });
});

describe("queueTotals and reviewProgress", () => {
  it("totals merchants, transactions and dollars", () => {
    const items = groupUncategorised([tx({}), tx({ merchant: "OTHER", amountCents: 250, isDebit: false })]);
    expect(queueTotals(items)).toEqual({ merchants: 2, transactions: 2, absCents: 1250 });
  });

  it("progress is the cleared fraction, clamped", () => {
    expect(reviewProgress(100, 25)).toBe(0.75);
    expect(reviewProgress(100, 100)).toBe(0);
    expect(reviewProgress(100, 0)).toBe(1);
    expect(reviewProgress(0, 0)).toBe(1);
    expect(reviewProgress(100, 150)).toBe(0);
  });
});

describe("buildEvidence", () => {
  it("aggregates by merchant key and ignores Uncategorised rows", () => {
    const evidence = buildEvidence([
      { merchant: "FAKE GROCER VIC", categoryName: "Groceries & Supermarkets", count: 5 },
      { merchant: "FAKE GROCER", categoryName: "Groceries & Supermarkets", count: 3 },
      { merchant: "FAKE GROCER", categoryName: "Uncategorised", count: 9 },
      { merchant: "FAKE GROCER", categoryName: "Shopping & Home", count: 1 },
    ]);
    expect(evidence).toHaveLength(1);
    expect(evidence[0].total).toBe(9);
    expect(evidence[0].byCategory).toEqual({ "Groceries & Supermarkets": 8, "Shopping & Home": 1 });
  });
});

describe("suggestForMerchant", () => {
  const evidence = buildEvidence([
    { merchant: "AFSH NOMINEES", categoryName: "Mortgage & Loan Payments", count: 81 },
    { merchant: "PLAN INTERNATIONAL", categoryName: "Other Everyday Spend", count: 148 },
    { merchant: "PLAN INTERNATIONAL", categoryName: "Groceries & Supermarkets", count: 2 },
    { merchant: "SPLIT SHOP", categoryName: "Groceries & Supermarkets", count: 5 },
    { merchant: "SPLIT SHOP", categoryName: "Shopping & Home", count: 5 },
    { merchant: "THIN EVIDENCE", categoryName: "Travel & Holidays", count: 1 },
    { merchant: "THIN EVIDENCE", categoryName: "Shopping & Home", count: 1 },
    { merchant: "EXACT ONE", categoryName: "Education & Kids", count: 1 },
    { merchant: "HONG KONG ASIAN FOOD SUPERMARKET", categoryName: "Groceries & Supermarkets", count: 133 },
  ]);

  it("suggests from exact key evidence even with a single row", () => {
    const s = suggestForMerchant("EXACT ONE", evidence);
    expect(s).toMatchObject({ categoryName: "Education & Kids", match: "exact", evidenceCount: 1 });
  });

  it("suggests from space-insensitive containment (OCR variants)", () => {
    const s = suggestForMerchant("TOAFSHNOMINEESAFSHNOMINEES", evidence);
    expect(s).toMatchObject({
      categoryName: "Mortgage & Loan Payments",
      match: "contains",
      evidenceMerchant: "AFSH NOMINEES",
      evidenceCount: 81,
    });
  });

  it("suggests from containment for concatenated names", () => {
    const s = suggestForMerchant("PLANINTERNATIONALAUSTRASOUTHBANK", evidence);
    expect(s).toMatchObject({ categoryName: "Other Everyday Spend", match: "contains", evidenceCount: 148 });
  });

  it("suggests from strong token overlap", () => {
    const s = suggestForMerchant("HONG KONG ASIAN FOOD SUPECLAYTON", evidence);
    expect(s).toMatchObject({ categoryName: "Groceries & Supermarkets", evidenceCount: 133 });
  });

  it("returns null when evidence is tied between categories", () => {
    expect(suggestForMerchant("SPLIT SHOP", evidence)).toBeNull();
  });

  it("returns null without a strict majority", () => {
    expect(suggestForMerchant("THIN EVIDENCE", evidence)).toBeNull();
  });

  it("returns null when there is no similar merchant at all", () => {
    expect(suggestForMerchant("COMPLETELY UNKNOWN MERCHANT", evidence)).toBeNull();
  });

  it("prefers exact matches over containment matches", () => {
    const ev = buildEvidence([
      { merchant: "FAKE GROCER", categoryName: "Groceries & Supermarkets", count: 3 },
      { merchant: "FAKE GROCER EXPRESS", categoryName: "Shopping & Home", count: 50 },
    ]);
    const s = suggestForMerchant("FAKE GROCER", ev);
    expect(s).toMatchObject({ categoryName: "Groceries & Supermarkets", match: "exact" });
  });
});

describe("attachSuggestions", () => {
  it("attaches suggestions without mutating the originals", () => {
    const items = groupUncategorised([tx({ merchant: "EXACT ONE" })]);
    const evidence = buildEvidence([{ merchant: "EXACT ONE", categoryName: "Education & Kids", count: 4 }]);
    const attached = attachSuggestions(items, evidence);
    expect(attached[0].suggestion?.categoryName).toBe("Education & Kids");
    expect(items[0].suggestion).toBeNull();
  });
});
