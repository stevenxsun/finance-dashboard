import { describe, expect, it } from "vitest";
import {
  adoptServerQueue,
  applyMerchantOutcome,
  attachSuggestions,
  buildEvidence,
  firstVisibleKey,
  groupUncategorised,
  nextVisibleKey,
  queueByAccount,
  queueTotals,
  removeTransactionFromQueue,
  reviewProgress,
  reviewSubheading,
  sortQueue,
  suggestForMerchant,
  totalsEqual,
  visibleQueueItems,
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

  it("subheading renders the queue totals line", () => {
    expect(reviewSubheading({ merchants: 2, transactions: 1449, absCents: 84386493 })).toBe(
      "1,449 transaction(s) · 2 merchant(s) · $843,864.93",
    );
    expect(reviewSubheading({ merchants: 0, transactions: 0, absCents: 0 })).toBe(
      "0 transaction(s) · 0 merchant(s) · $0.00",
    );
  });

  it("subheading follows local queue updates in the same derivation as the totals", () => {
    const items = groupUncategorised([
      tx({ id: "a", merchant: "FAKE GROCER", amountCents: 1000 }),
      tx({ id: "b", merchant: "OTHER SHOP", amountCents: 250, isDebit: false }),
    ]);
    expect(reviewSubheading(queueTotals(items))).toBe("2 transaction(s) · 2 merchant(s) · $12.50");
    const next = applyMerchantOutcome(items, items[0].key, {
      changedIds: ["a"],
      changedDebitCents: 1000,
      changedCreditCents: 0,
      changedByAccount: [{ slug: "offset", count: 1, debitCents: 1000, creditCents: 0 }],
    });
    expect(reviewSubheading(queueTotals(next))).toBe("1 transaction(s) · 1 merchant(s) · $2.50");
  });

  it("subheading and totals restore together after an undo-style queue replacement", () => {
    const items = groupUncategorised([
      tx({ id: "a", merchant: "FAKE GROCER", amountCents: 1000 }),
      tx({ id: "b", merchant: "OTHER SHOP", amountCents: 250, isDebit: false }),
    ]);
    const applied = applyMerchantOutcome(items, items[0].key, {
      changedIds: ["a"],
      changedDebitCents: 1000,
      changedCreditCents: 0,
      changedByAccount: [{ slug: "offset", count: 1, debitCents: 1000, creditCents: 0 }],
    });
    expect(queueTotals(applied)).toEqual({ merchants: 1, transactions: 1, absCents: 250 });
    // Undo adopts the server's restored queue wholesale; every derived
    // line (subheading, progress totals, account chips) reads from that
    // same snapshot, so they restore in the same render.
    const restored = items;
    const totals = queueTotals(restored);
    expect(totals).toEqual({ merchants: 2, transactions: 2, absCents: 1250 });
    expect(reviewSubheading(totals)).toBe("2 transaction(s) · 2 merchant(s) · $12.50");
    expect(queueByAccount(restored)).toEqual([{ slug: "offset", name: "Hopkin Offset", count: 2 }]);
  });

  it("totalsEqual compares all three fields", () => {
    const t = { merchants: 2, transactions: 3, absCents: 400 };
    expect(totalsEqual(t, { ...t })).toBe(true);
    expect(totalsEqual(t, { ...t, merchants: 1 })).toBe(false);
    expect(totalsEqual(t, { ...t, transactions: 2 })).toBe(false);
    expect(totalsEqual(t, { ...t, absCents: 401 })).toBe(false);
  });

  it("progress is the cleared fraction, clamped", () => {
    expect(reviewProgress(100, 25)).toBe(0.75);
    expect(reviewProgress(100, 100)).toBe(0);
    expect(reviewProgress(100, 0)).toBe(1);
    expect(reviewProgress(0, 0)).toBe(1);
    expect(reviewProgress(100, 150)).toBe(0);
  });
});

describe("adoptServerQueue", () => {
  const before = { merchants: 792, transactions: 1374, absCents: 80710356 };
  const afterApply = { merchants: 791, transactions: 1373, absCents: 80710255 };

  it("adopts when there is no local change to protect", () => {
    expect(adoptServerQueue(null, before)).toBe(true);
  });

  it("adopts the payload that matches the post-change totals (server caught up)", () => {
    expect(adoptServerQueue({ before, after: afterApply }, afterApply)).toBe(true);
  });

  it("ignores a stale payload carrying the pre-change totals", () => {
    expect(adoptServerQueue({ before, after: afterApply }, before)).toBe(false);
  });

  it("after an undo, ignores the in-flight post-apply payload and adopts the restored one", () => {
    // Undo sets the guard from the post-apply totals to the restored
    // totals; the apply's late refresh payload still carries the
    // post-apply totals and must not overwrite the restored queue.
    const guard = { before: afterApply, after: before };
    expect(adoptServerQueue(guard, afterApply)).toBe(false);
    expect(adoptServerQueue(guard, before)).toBe(true);
  });

  it("adopts a payload matching neither side (external change wins)", () => {
    const external = { merchants: 700, transactions: 1200, absCents: 50000000 };
    expect(adoptServerQueue({ before, after: afterApply }, external)).toBe(true);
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

describe("visibleQueueItems and firstVisibleKey", () => {
  const items = groupUncategorised([
    tx({ merchant: "AAA", amountCents: 300 }),
    tx({ merchant: "BBB", amountCents: 200 }),
    tx({ merchant: "CCC", amountCents: 100 }),
  ]);
  const skipped = new Set(["BBB"]);

  it("filters by skipped state", () => {
    expect(visibleQueueItems(items, "all", skipped).map((i) => i.key)).toEqual(["AAA", "BBB", "CCC"]);
    expect(visibleQueueItems(items, "pending", skipped).map((i) => i.key)).toEqual(["AAA", "CCC"]);
    expect(visibleQueueItems(items, "skipped", skipped).map((i) => i.key)).toEqual(["BBB"]);
  });

  it("selects the first merchant of the filtered list on filter change", () => {
    expect(firstVisibleKey(items, "skipped", skipped)).toBe("BBB");
    expect(firstVisibleKey(items, "pending", skipped)).toBe("AAA");
    expect(firstVisibleKey(items, "skipped", new Set())).toBeNull();
  });
});

describe("nextVisibleKey", () => {
  const items = groupUncategorised([
    tx({ merchant: "AAA", amountCents: 400 }),
    tx({ merchant: "BBB", amountCents: 300 }),
    tx({ merchant: "CCC", amountCents: 200 }),
    tx({ merchant: "DDD", amountCents: 100 }),
  ]);
  const oldKeys = items.map((i) => i.key);

  it("advances to the next visible merchant after the handled one", () => {
    const remaining = items.filter((i) => i.key !== "BBB");
    expect(nextVisibleKey(oldKeys, "BBB", remaining, new Set())).toBe("CCC");
  });

  it("prefers unskipped merchants when advancing", () => {
    const remaining = items.filter((i) => i.key !== "AAA");
    expect(nextVisibleKey(oldKeys, "AAA", remaining, new Set(["BBB"]))).toBe("CCC");
  });

  it("wraps to the first visible merchant at the end of the queue", () => {
    const remaining = items.filter((i) => i.key !== "DDD");
    expect(nextVisibleKey(oldKeys, "DDD", remaining, new Set())).toBe("AAA");
  });

  it("returns null when nothing is visible", () => {
    expect(nextVisibleKey(oldKeys, "AAA", [], new Set())).toBeNull();
  });
});

describe("applyMerchantOutcome", () => {
  const rows = [
    tx({ id: "t1", merchant: "FAKE GROCER", amountCents: 2000, date: "2025-03-01" }),
    tx({ id: "t2", merchant: "FAKE GROCER", amountCents: 500, isDebit: false, date: "2025-03-02" }),
    tx({
      id: "t3",
      merchant: "FAKE GROCER",
      amountCents: 3000,
      accountId: "acct-2",
      accountSlug: "coles",
      accountName: "Coles",
      date: "2025-03-03",
      hasSingleOverride: true,
    }),
    tx({ id: "t4", merchant: "OTHER SHOP", amountCents: 100 }),
  ];

  it("subtracts changed rows exactly and drops the merchant when cleared", () => {
    const items = groupUncategorised(rows);
    const next = applyMerchantOutcome(items, "FAKE GROCER", {
      changedIds: ["t1", "t2", "t3"],
      changedDebitCents: 5000,
      changedCreditCents: 500,
      changedByAccount: [
        { slug: "offset", count: 2, debitCents: 2000, creditCents: 500 },
        { slug: "coles", count: 1, debitCents: 3000, creditCents: 0 },
      ],
    });
    expect(next.map((i) => i.key)).toEqual(["OTHER SHOP"]);
    expect(queueTotals(next)).toEqual({ merchants: 1, transactions: 1, absCents: 100 });
  });

  it("keeps single-override rows with exact remaining totals", () => {
    const items = groupUncategorised(rows);
    const next = applyMerchantOutcome(items, "FAKE GROCER", {
      changedIds: ["t1", "t2"],
      changedDebitCents: 2000,
      changedCreditCents: 500,
      changedByAccount: [{ slug: "offset", count: 2, debitCents: 2000, creditCents: 500 }],
    });
    const grocer = next.find((i) => i.key === "FAKE GROCER")!;
    expect(grocer.count).toBe(1);
    expect(grocer.debitCents).toBe(3000);
    expect(grocer.creditCents).toBe(0);
    expect(grocer.absCents).toBe(3000);
    expect(grocer.accounts).toEqual([{ slug: "coles", name: "Coles", count: 1 }]);
    expect(grocer.preview.map((r) => r.id)).toEqual(["t3"]);
    expect(grocer.minDate).toBe("2025-03-03");
    expect(grocer.maxDate).toBe("2025-03-03");
  });

  it("does not mutate the original items", () => {
    const items = groupUncategorised(rows);
    applyMerchantOutcome(items, "FAKE GROCER", {
      changedIds: ["t1"],
      changedDebitCents: 2000,
      changedCreditCents: 0,
      changedByAccount: [{ slug: "offset", count: 1, debitCents: 2000, creditCents: 0 }],
    });
    expect(items.find((i) => i.key === "FAKE GROCER")!.count).toBe(3);
  });
});

describe("removeTransactionFromQueue", () => {
  it("removes one row with exact amounts and account counts", () => {
    const items = groupUncategorised([
      tx({ id: "t1", merchant: "FAKE GROCER", amountCents: 2000, date: "2025-03-01" }),
      tx({ id: "t2", merchant: "FAKE GROCER", amountCents: 500, isDebit: false, date: "2025-03-05" }),
    ]);
    const next = removeTransactionFromQueue(items, "FAKE GROCER", "t2");
    expect(next[0].count).toBe(1);
    expect(next[0].debitCents).toBe(2000);
    expect(next[0].creditCents).toBe(0);
    expect(next[0].maxDate).toBe("2025-03-01");
    expect(next[0].accounts).toEqual([{ slug: "offset", name: "Hopkin Offset", count: 1 }]);
  });

  it("drops the merchant when its last row is removed", () => {
    const items = groupUncategorised([tx({ id: "t1", merchant: "FAKE GROCER" }), tx({ merchant: "OTHER" })]);
    const next = removeTransactionFromQueue(items, "FAKE GROCER", "t1");
    expect(next.map((i) => i.key)).toEqual(["OTHER"]);
  });
});

describe("queueByAccount", () => {
  it("sums per-account counts across merchants", () => {
    const items = groupUncategorised([
      tx({ merchant: "AAA" }),
      tx({ merchant: "BBB", accountId: "acct-2", accountSlug: "coles", accountName: "Coles" }),
      tx({ merchant: "BBB" }),
    ]);
    expect(queueByAccount(items)).toEqual([
      { slug: "offset", name: "Hopkin Offset", count: 2 },
      { slug: "coles", name: "Coles", count: 1 },
    ]);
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
