import { describe, expect, it } from "vitest";
import {
  assignStatementSequence,
  compareDisplayOrder,
  parseSortDirection,
  type StatementOrderInput,
} from "@/lib/statement-order";

let tick = 0;
const row = (
  id: string,
  date: string,
  amountCents: number,
  isDebit: boolean,
  balanceCents: number | null,
  createdAt?: string,
): StatementOrderInput => ({
  id,
  date,
  amountCents,
  isDebit,
  balanceCents,
  // Default: strictly increasing created_at in construction order, so
  // tests control the baseline order by the order they build rows.
  createdAt: createdAt ?? new Date(Date.UTC(2026, 0, 1) + tick++ * 1000).toISOString(),
});

const ids = (rows: StatementOrderInput[]) => rows.map((r) => r.id);

describe("assignStatementSequence (asset account, debitSign -1)", () => {
  it("orders the 15–16 Jul 2015 Hopkin Offset rows in statement order", () => {
    // Prior balance $88,662.94 (end of 14 Jul 2015). Rows are built in
    // the WRONG baseline order (payment before transfer) to prove the
    // balance chain, not created_at, decides.
    const prior = row("prior", "2015-07-14", 100000, true, 8866294);
    const afshPayment = row("afsh", "2015-07-15", 8398800, true, 6966294);
    const transferIn = row("transfer", "2015-07-15", 6498800, false, 15365094);
    const goodstart = row("goodstart", "2015-07-16", 46091, true, 7066080);
    const salary = row("salary", "2015-07-16", 145877, false, 7112171);

    const { ordered, sequenceById } = assignStatementSequence(
      [afshPayment, goodstart, prior, transferIn, salary],
      -1,
    );

    // Statement order: transfer in first, then the AFSH payment out;
    // salary before the Goodstart debit. Balances chain top-to-bottom.
    expect(ids(ordered)).toEqual(["prior", "transfer", "afsh", "salary", "goodstart"]);
    expect(sequenceById.get("transfer")).toBeLessThan(sequenceById.get("afsh") as number);

    // Newest-first display is the exact reverse, so the AFSH payment
    // sits ABOVE the transfer and balances chain bottom-to-top.
    const newestFirst = [...ordered].reverse();
    expect(ids(newestFirst)).toEqual(["goodstart", "salary", "afsh", "transfer", "prior"]);
  });

  it("chains same-day rows regardless of input order", () => {
    const a = row("a", "2025-03-01", 10000, false, 10000); // +100 → 100
    const b = row("b", "2025-03-01", 3000, true, 7000); // −30 → 70
    const c = row("c", "2025-03-01", 500, false, 7500); // +5 → 75
    const { ordered } = assignStatementSequence([c, a, b], -1);
    expect(ids(ordered)).toEqual(["a", "b", "c"]);
  });

  it("carries the closing balance across dates", () => {
    const d1a = row("d1a", "2025-03-01", 10000, false, 10000);
    const d2b = row("d2b", "2025-03-02", 2000, true, 5000); // −20 → 50
    const d2a = row("d2a", "2025-03-02", 3000, true, 7000); // −30 → 70
    const { ordered } = assignStatementSequence([d2b, d1a, d2a], -1);
    expect(ids(ordered)).toEqual(["d1a", "d2a", "d2b"]);
  });

  it("breaks ambiguous identical matches by (created_at, id)", () => {
    // Two zero-amount rows share amount and balance; only baseline
    // order can separate them.
    const first = row("zz-first", "2025-03-01", 0, true, 5000, "2026-01-01T00:00:01.000Z");
    const second = row("aa-second", "2025-03-01", 0, true, 5000, "2026-01-01T00:00:02.000Z");
    const opener = row("opener", "2025-02-28", 5000, false, 5000, "2026-01-01T00:00:00.000Z");
    const { ordered } = assignStatementSequence([second, first, opener], -1);
    expect(ids(ordered)).toEqual(["opener", "zz-first", "aa-second"]);
  });

  it("recovers within-day order after a chain break (missing row)", () => {
    // Day 2's chain starts $50 higher than day 1 closed — a credit is
    // missing (the known seed-export gaps). The day must still order
    // by its own chain: +10 → 160, −60 → 100.
    const d1 = row("d1", "2025-03-01", 10000, false, 10000);
    const d2b = row("d2b", "2025-03-02", 6000, true, 10000);
    const d2a = row("d2a", "2025-03-02", 1000, false, 16000);
    const { ordered } = assignStatementSequence([d2b, d1, d2a], -1);
    expect(ids(ordered)).toEqual(["d1", "d2a", "d2b"]);
  });

  it("falls back to baseline order when nothing can chain", () => {
    const x = row("x", "2025-03-01", 1000, true, 999999, "2026-01-01T00:00:01.000Z");
    const y = row("y", "2025-03-01", 2000, true, 888888, "2026-01-01T00:00:02.000Z");
    const { ordered } = assignStatementSequence([y, x], -1);
    expect(ids(ordered)).toEqual(["x", "y"]);
  });

  it("places a balance-less row by lookahead so the chain continues", () => {
    const a = row("a", "2025-03-01", 10000, false, 10000); // +100 → 100
    const noBal = row("nobal", "2025-03-01", 3000, true, null); // −30 → 70 (unrecorded)
    const c = row("c", "2025-03-01", 500, false, 7500); // +5 → 75
    // Baseline order puts c before nobal; only nobal-then-c chains.
    const { ordered } = assignStatementSequence([a, c, noBal], -1);
    expect(ids(ordered)).toEqual(["a", "nobal", "c"]);
  });

  it("keeps baseline order when no row has a stored balance", () => {
    const a = row("a", "2025-03-01", 1000, false, null, "2026-01-01T00:00:01.000Z");
    const b = row("b", "2025-03-01", 400, true, null, "2026-01-01T00:00:02.000Z");
    const { ordered, sequenceById } = assignStatementSequence([b, a], -1);
    expect(ids(ordered)).toEqual(["a", "b"]);
    expect(sequenceById.get("a")).toBe(0);
    expect(sequenceById.get("b")).toBe(1);
  });

  it("handles an empty account", () => {
    const { ordered, sequenceById } = assignStatementSequence([], -1);
    expect(ordered).toEqual([]);
    expect(sequenceById.size).toBe(0);
  });
});

describe("assignStatementSequence (credit card, debitSign +1, owed-positive)", () => {
  it("chains purchases up and repayments down", () => {
    const repay = row("repay", "2025-03-01", 5500, false, 0); // repayment → owed 0
    const purchase = row("purchase", "2025-03-01", 5500, true, 5500); // purchase → owed 55
    const purchase2 = row("purchase2", "2025-03-01", 1200, true, 1200); // → owed 12
    const { ordered } = assignStatementSequence([repay, purchase2, purchase], 1);
    expect(ids(ordered)).toEqual(["purchase", "repay", "purchase2"]);
  });
});

describe("compareDisplayOrder", () => {
  it("orders by date, then account, then statement sequence", () => {
    const keys = [
      { date: "2025-03-02", accountKey: "ANZ Credit Card", sequence: 5 },
      { date: "2025-03-01", accountKey: "Hopkin Offset", sequence: 9 },
      { date: "2025-03-01", accountKey: "ANZ Credit Card", sequence: 3 },
      { date: "2025-03-01", accountKey: "ANZ Credit Card", sequence: 2 },
    ];
    const sorted = [...keys].sort(compareDisplayOrder);
    expect(sorted.map((k) => `${k.date}|${k.accountKey}|${k.sequence}`)).toEqual([
      "2025-03-01|ANZ Credit Card|2",
      "2025-03-01|ANZ Credit Card|3",
      "2025-03-01|Hopkin Offset|9",
      "2025-03-02|ANZ Credit Card|5",
    ]);
  });
});

describe("parseSortDirection", () => {
  it("defaults to newest-first; only 'asc' flips", () => {
    expect(parseSortDirection(undefined)).toBe("desc");
    expect(parseSortDirection(null)).toBe("desc");
    expect(parseSortDirection("desc")).toBe("desc");
    expect(parseSortDirection("anything")).toBe("desc");
    expect(parseSortDirection("asc")).toBe("asc");
  });
});
