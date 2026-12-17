import { describe, expect, it } from "vitest";
import {
  computeRunningBalances,
  debitSignForKind,
  findReconciliationMismatches,
  type RunningBalanceInput,
} from "@/lib/running-balance";

const row = (
  id: string,
  amountCents: number,
  isDebit: boolean,
  balanceCents: number | null = null,
): RunningBalanceInput => ({ id, amountCents, isDebit, balanceCents });

describe("computeRunningBalances (asset account, debitSign -1)", () => {
  it("shows stored balances exactly and computes between anchors", () => {
    const rows = [
      row("a", 10000, false, 10000), // +100 → 100.00 stored
      row("b", 3000, true), // −30 → 70.00
      row("c", 500, false), // +5 → 75.00
      row("d", 2500, true, 5000), // −25 → 50.00 stored
    ];
    const { byId, anchored } = computeRunningBalances(rows, -1);
    expect(anchored).toBe(true);
    expect(byId.get("a")).toEqual({ balanceAfterCents: 10000, source: "stored" });
    expect(byId.get("b")).toEqual({ balanceAfterCents: 7000, source: "computed" });
    expect(byId.get("c")).toEqual({ balanceAfterCents: 7500, source: "computed" });
    expect(byId.get("d")).toEqual({ balanceAfterCents: 5000, source: "stored" });
  });

  it("re-anchors when a stored balance disagrees with naive accumulation", () => {
    // Forward accumulation from a would give c = 10000 − 3000 = 7000,
    // but the statement says 6500 (e.g. a fee row is missing). The
    // stored value wins at c, and b is computed backward from c.
    const rows = [
      row("a", 10000, false, 10000),
      row("b", 3000, true),
      row("c", 0, true, 6500),
      row("d", 500, true),
    ];
    const { byId } = computeRunningBalances(rows, -1);
    expect(byId.get("c")).toEqual({ balanceAfterCents: 6500, source: "stored" });
    // b = c − signed(c) = 6500 − 0 = 6500 (backward from the anchor),
    // NOT 7000 (forward from a).
    expect(byId.get("b")?.balanceAfterCents).toBe(6500);
    // Tail walks forward from the last anchor.
    expect(byId.get("d")?.balanceAfterCents).toBe(6000);
    expect(byId.get("a")?.balanceAfterCents).toBe(10000);
  });

  it("walks backward before the first anchor", () => {
    const rows = [
      row("a", 1000, true), // before first stored balance
      row("b", 2000, false, 5000),
    ];
    const { byId } = computeRunningBalances(rows, -1);
    expect(byId.get("b")?.balanceAfterCents).toBe(5000);
    expect(byId.get("a")?.balanceAfterCents).toBe(3000); // 5000 − 2000
  });

  it("falls back to a running total from zero with no stored balances", () => {
    const rows = [row("a", 1000, false), row("b", 400, true), row("c", 100, true)];
    const { byId, anchored } = computeRunningBalances(rows, -1);
    expect(anchored).toBe(false);
    expect(byId.get("a")?.balanceAfterCents).toBe(1000);
    expect(byId.get("b")?.balanceAfterCents).toBe(600);
    expect(byId.get("c")?.balanceAfterCents).toBe(500);
    expect(byId.get("c")?.source).toBe("computed");
  });

  it("respects same-day input order (statement order within a day)", () => {
    // Two same-day debits either side of a stored balance: order given
    // is the order applied.
    const rows = [
      row("a", 10000, false, 10000),
      row("b", 1000, true),
      row("c", 2000, true, 7000),
      row("d", 500, true),
    ];
    const { byId } = computeRunningBalances(rows, -1);
    expect(byId.get("b")?.balanceAfterCents).toBe(9000);
    expect(byId.get("c")?.balanceAfterCents).toBe(7000);
    expect(byId.get("d")?.balanceAfterCents).toBe(6500);
  });
});

describe("computeRunningBalances (credit card, debitSign +1, owed-positive)", () => {
  it("mirrors the seed convention: a debit increases the owed balance", () => {
    const rows = [
      row("a", 0, false, 0),
      row("b", 5500, true), // $55 purchase → owed 55.00
      row("c", 5500, false), // repayment → owed 0
      row("d", 1200, true, 1200),
    ];
    const { byId } = computeRunningBalances(rows, 1);
    expect(byId.get("b")?.balanceAfterCents).toBe(5500);
    expect(byId.get("c")?.balanceAfterCents).toBe(0);
    expect(byId.get("d")).toEqual({ balanceAfterCents: 1200, source: "stored" });
  });

  it("debitSignForKind maps kinds to conventions", () => {
    expect(debitSignForKind("credit-card")).toBe(1);
    expect(debitSignForKind("transaction")).toBe(-1);
    expect(debitSignForKind("anything-else")).toBe(-1);
  });
});

describe("findReconciliationMismatches", () => {
  it("reports nothing when statement movement matches the rows", () => {
    const rows = [
      row("a", 10000, false, 10000),
      row("b", 3000, true),
      row("c", 2500, true, 4500), // 10000 − 3000 − 2500 = 4500 ✓
    ];
    expect(findReconciliationMismatches(rows, -1)).toEqual([]);
  });

  it("flags a segment whose movement does not explain the stored delta", () => {
    const rows = [
      row("a", 10000, false, 10000),
      row("b", 3000, true),
      row("c", 0, true, 6500), // expected 7000, statement says 6500
      row("d", 500, true, 6000), // 6500 − 500 = 6000 ✓ clean segment
    ];
    const mismatches = findReconciliationMismatches(rows, -1);
    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toEqual({
      fromId: "a",
      toId: "c",
      storedDeltaCents: -3500,
      accumulatedCents: -3000,
      discrepancyCents: -500,
    });
  });

  it("uses the card sign convention when checking card segments", () => {
    const rows = [
      row("a", 5500, true, 5500),
      row("b", 5500, false, 0), // repayment clears the owed balance ✓
    ];
    expect(findReconciliationMismatches(rows, 1)).toEqual([]);
    // Same rows under the asset convention would (wrongly) mismatch.
    expect(findReconciliationMismatches(rows, -1)).toHaveLength(1);
  });

  it("ignores spans before the first and after the last stored balance", () => {
    const rows = [row("a", 100, true), row("b", 100, true, 5000), row("c", 100, true)];
    expect(findReconciliationMismatches(rows, -1)).toEqual([]);
  });
});
