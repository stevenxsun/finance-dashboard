import { describe, expect, it } from "vitest";
import {
  assignStatementSequence,
  compareDisplayOrder,
  compareStatementSequence,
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

  it("backtracks when the first chaining pick dead-ends (11 Aug 2015)", () => {
    // Real Hopkin Offset day. Prior balance $6,097.63. Both the
    // −$4,439.26 debit and the +$5,175.00 credit chain from it, but
    // taking the debit first (baseline order, as built here) strands
    // the rest of the day; only backtracking finds the full chain
    // +$5,175.00 → −$2,530.00 → −$2,645.00 → −$4,439.26, which then
    // chains into the next day's +$1,000.00.
    const prior = row("prior", "2015-08-10", 609763, false, 609763);
    const d4439 = row("d4439", "2015-08-11", 443926, true, 165837);
    const d2530 = row("d2530", "2015-08-11", 253000, true, 874263);
    const d2645 = row("d2645", "2015-08-11", 264500, true, 609763);
    const c5175 = row("c5175", "2015-08-11", 517500, false, 1127263);
    const nextDay = row("next", "2015-08-12", 100000, false, 265837);

    const { ordered } = assignStatementSequence(
      [d4439, d2530, d2645, c5175, nextDay, prior],
      -1,
    );
    expect(ids(ordered)).toEqual(["prior", "c5175", "d2530", "d2645", "d4439", "next"]);

    // Every balance chains top-to-bottom in statement order.
    let balance = 0;
    for (const r of ordered) {
      balance += r.isDebit ? -r.amountCents : r.amountCents;
      expect(balance).toBe(r.balanceCents);
    }
  });

  it("backtracks past a synthetic greedy dead-end", () => {
    // From $100.00 both A (−$40 → $60) and B (+$50 → $150) chain;
    // baseline order tries A first and strands B and C. The full
    // chain is B → C (−$50 → $100) → A.
    const prior = row("prior", "2025-03-01", 10000, false, 10000);
    const a = row("a", "2025-03-02", 4000, true, 6000);
    const b = row("b", "2025-03-02", 5000, false, 15000);
    const c = row("c", "2025-03-02", 5000, true, 10000);
    const { ordered } = assignStatementSequence([a, b, c, prior], -1);
    expect(ids(ordered)).toEqual(["prior", "b", "c", "a"]);
  });

  it("backtracks through a balance-less row placed by lookahead", () => {
    // True order: B (+$50 → $150), N (−$50, unrecorded → $100),
    // A (−$40 → $60). Greedy takes A first (it chains from $100)
    // and dead-ends; the search must undo A, take B, then place N
    // by lookahead so A chains last.
    const prior = row("prior", "2025-03-01", 10000, false, 10000);
    const a = row("a", "2025-03-02", 4000, true, 6000);
    const n = row("n", "2025-03-02", 5000, true, null);
    const b = row("b", "2025-03-02", 5000, false, 15000);
    const { ordered } = assignStatementSequence([a, n, b, prior], -1);
    expect(ids(ordered)).toEqual(["prior", "b", "n", "a"]);
  });

  it("falls back to greedy order when the search cap is exhausted", () => {
    // Pathological day: 11 credits (+$100 → $1,100) and 9 debits
    // (−$100 → $1,000) alternating between two balances. No full
    // chain exists (two credits too many), and the alternating
    // permutations exceed the node cap, so the search must abandon
    // and return the greedy ordering: alternating pairs in baseline
    // order, then the two leftover credits.
    const prior = row("prior", "2025-03-01", 100000, false, 100000);
    const credits = Array.from({ length: 11 }, (_, i) =>
      row(`c${i + 1}`, "2025-03-02", 10000, false, 110000),
    );
    const debits = Array.from({ length: 9 }, (_, i) =>
      row(`d${i + 1}`, "2025-03-02", 10000, true, 100000),
    );
    const input = [prior, ...credits, ...debits];

    const first = assignStatementSequence(input, -1);
    const second = assignStatementSequence(input, -1);
    expect(ids(first.ordered)).toEqual(ids(second.ordered)); // deterministic

    const expected = ["prior"];
    for (let i = 1; i <= 9; i += 1) expected.push(`c${i}`, `d${i}`);
    expected.push("c10", "c11");
    expect(ids(first.ordered)).toEqual(expected);

    // 19 of the day's 20 links chain; only the final credit breaks.
    let balance = 100000;
    let chained = 0;
    for (const r of first.ordered.slice(1)) {
      const next = balance + (r.isDebit ? -r.amountCents : r.amountCents);
      if (next === r.balanceCents) chained += 1;
      balance = r.balanceCents as number;
    }
    expect(chained).toBe(19);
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

  it("chains across interleaved transaction dates (ANZ CC, Nov 2015)", () => {
    // Real ANZ Credit Card rows. Statements order by posting date;
    // the stored date is the transaction date, so the 6 Nov purchase
    // posts after two 7 Nov purchases. Date-grouped ordering cannot
    // chain this; the global balance chain must.
    const opener = row("opener", "2015-11-04", 317094, true, 317094); // owed $3,170.94
    const repay = row("repay", "2015-11-05", 69500, false, 247594); // −$695.00 → $2,475.94
    const p2865 = row("p2865", "2015-11-07", 2865, true, 250459); // +$28.65 → $2,504.59
    const p3370 = row("p3370", "2015-11-07", 3370, true, 253829); // +$33.70 → $2,538.29
    const p900 = row("p900", "2015-11-06", 900, true, 254729); // +$9.00 → $2,547.29

    const { ordered } = assignStatementSequence([p900, p3370, repay, p2865, opener], 1);
    expect(ids(ordered)).toEqual(["opener", "repay", "p2865", "p3370", "p900"]);

    // The 6 Nov row sits after the 7 Nov rows: dates interleave.
    expect(ordered[4].date).toBe("2015-11-06");
    expect(ordered[3].date).toBe("2015-11-07");

    // Every balance chains top-to-bottom in statement order.
    let balance = 0;
    for (const r of ordered) {
      balance += r.isDebit ? r.amountCents : -r.amountCents;
      expect(balance).toBe(r.balanceCents);
    }
  });
});

describe("assignStatementSequence (global chaining)", () => {
  it("re-anchors at the best earliest row after a genuine gap", () => {
    // Segment 1 closes at $70.00. A +$50.00 credit is missing, so
    // segment 2 starts at $120.00: +$50.00 → $170.00, −$60.00 →
    // $110.00. The second segment's rows are built in the wrong
    // baseline order; re-anchoring must still pick its true head.
    const a1 = row("a1", "2025-03-01", 10000, false, 10000);
    const a2 = row("a2", "2025-03-02", 3000, true, 7000);
    const b2 = row("b2", "2025-03-05", 6000, true, 11000);
    const b1 = row("b1", "2025-03-04", 5000, false, 17000);
    const { ordered } = assignStatementSequence([b2, a2, b1, a1], -1);
    expect(ids(ordered)).toEqual(["a1", "a2", "b1", "b2"]);
  });

  it("orders duplicate amount+balance rows at their two chain points", () => {
    // x1 and x2 are identical (−$30.00 → $70.00) at two points where
    // the balance revisits $100.00. Both must chain, baseline-first
    // copy first.
    const opener = row("opener", "2025-03-01", 10000, false, 10000);
    const x1 = row("x1", "2025-03-02", 3000, true, 7000);
    const y = row("y", "2025-03-03", 3000, false, 10000);
    const x2 = row("x2", "2025-03-04", 3000, true, 7000);
    const z = row("z", "2025-03-05", 1000, true, 6000);
    const { ordered } = assignStatementSequence([x2, z, y, x1, opener], -1);
    expect(ids(ordered)).toEqual(["opener", "x1", "y", "x2", "z"]);

    let balance = 0;
    for (const r of ordered) {
      balance += r.isDebit ? -r.amountCents : r.amountCents;
      expect(balance).toBe(r.balanceCents);
    }
  });

  it("does not jump to a coincidental far-future link after a gap", () => {
    // After a2 (balance $70.00) the chain genuinely breaks: segment
    // B starts at $120.00 (missing credit). A row six months later
    // happens to require $70.00; without a forward window the walk
    // would chain it and strand segment B out of order. The window
    // excludes it, so B re-anchors first and the far segment follows.
    const a1 = row("a1", "2025-03-01", 10000, false, 10000);
    const a2 = row("a2", "2025-03-02", 3000, true, 7000);
    const b1 = row("b1", "2025-03-05", 5000, false, 17000);
    const b2 = row("b2", "2025-03-06", 6000, true, 11000);
    const f1 = row("f1", "2025-09-01", 1000, true, 6000);
    const f2 = row("f2", "2025-09-02", 1000, true, 5000);
    const { ordered } = assignStatementSequence([f2, b2, f1, a2, b1, a1], -1);
    expect(ids(ordered)).toEqual(["a1", "a2", "b1", "b2", "f1", "f2"]);
  });

  it("does not strand a balance cycle when both branches chain the horizon", () => {
    // 11 Aug 2015 pattern with a long tail: +$5,175.00 → −$2,530.00
    // → −$2,645.00 returns to the start balance, then −$4,439.26
    // chains onward. Taking −$4,439.26 first (baseline order, as
    // built here) also chains the full search horizon, so a plain
    // link count ties — but it strands the cycle rows, which then
    // surface as breaks at the next gap. The search must prefer
    // the branch that strands nothing.
    const prior = row("prior", "2015-08-10", 609763, false, 609763);
    const d4439 = row("d4439", "2015-08-11", 443926, true, 165837);
    const d2530 = row("d2530", "2015-08-11", 253000, true, 874263);
    const d2645 = row("d2645", "2015-08-11", 264500, true, 609763);
    const c5175 = row("c5175", "2015-08-11", 517500, false, 1127263);
    const followers: StatementOrderInput[] = [];
    let bal = 165837;
    for (let i = 0; i < 45; i += 1) {
      bal += 100;
      followers.push(row(`f${i}`, "2015-08-12", 100, false, bal));
    }
    const { ordered } = assignStatementSequence(
      [d4439, d2530, d2645, c5175, ...followers, prior],
      -1,
    );
    expect(ids(ordered).slice(0, 5)).toEqual(["prior", "c5175", "d2530", "d2645", "d4439"]);

    let balance = 0;
    for (const r of ordered) {
      balance += r.isDebit ? -r.amountCents : r.amountCents;
      expect(balance).toBe(r.balanceCents);
    }
  });

  it("chains a long-lag posting via the fallback window", () => {
    // Monthly card statements post some purchases weeks after
    // their transaction date: L is transacted 30 days before a2
    // but posts after it. No candidate sits inside the tight
    // 10-day window at a2's balance, so the fallback window must
    // still find L and chain the segment.
    const a1 = row("a1", "2025-03-01", 10000, false, 10000);
    const a2 = row("a2", "2025-04-15", 3000, true, 7000);
    const lag = row("lag", "2025-03-16", 1000, true, 6000);
    const a3 = row("a3", "2025-04-16", 500, true, 5500);
    const { ordered } = assignStatementSequence([a3, lag, a2, a1], -1);
    expect(ids(ordered)).toEqual(["a1", "a2", "lag", "a3"]);

    let balance = 0;
    for (const r of ordered) {
      balance += r.isDebit ? -r.amountCents : r.amountCents;
      expect(balance).toBe(r.balanceCents);
    }
  });

  it("ignores a coincidental link dated more than 10 days earlier", () => {
    // After a2 (20 Mar, balance $70.00) two rows require $70.00: a3
    // (21 Mar) and a stray s (2 Mar, 18 days before a2). The stray
    // is outside the candidate window, so a3 chains next and s is
    // re-anchored afterwards instead of stealing the link.
    const a1 = row("a1", "2025-03-01", 10000, false, 10000);
    const a2 = row("a2", "2025-03-20", 3000, true, 7000);
    const a3 = row("a3", "2025-03-21", 1000, true, 6000);
    const stray = row("stray", "2025-03-02", 1000, true, 6000);
    const { ordered } = assignStatementSequence([stray, a3, a2, a1], -1);
    expect(ids(ordered)).toEqual(["a1", "a2", "a3", "stray"]);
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

describe("compareStatementSequence", () => {
  it("orders by sequence alone, ignoring interleaved dates", () => {
    // Single-account display: the 6 Nov row (sequence 3) follows the
    // 7 Nov rows (sequences 1–2) because statement order says so.
    const keys = [
      { date: "2015-11-06", sequence: 3 },
      { date: "2015-11-07", sequence: 2 },
      { date: "2015-11-05", sequence: 0 },
      { date: "2015-11-07", sequence: 1 },
    ];
    const sorted = [...keys].sort(compareStatementSequence);
    expect(sorted.map((k) => `${k.date}|${k.sequence}`)).toEqual([
      "2015-11-05|0",
      "2015-11-07|1",
      "2015-11-07|2",
      "2015-11-06|3",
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
