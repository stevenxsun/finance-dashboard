/**
 * Running "balance after this transaction" per account timeline.
 *
 * Sign convention mirrors the stored statement balances exactly and
 * differs by account kind: asset/transaction accounts store an asset
 * balance (debit −, credit +); credit-card accounts store an
 * owed-positive balance (debit +, credit −, e.g. a $55 purchase takes
 * the balance from 0 to 5500). Stored values are displayed as-is and
 * never sign-flipped; computation uses the account's own convention.
 *
 * Anchoring: rows carrying a stored balance_cents are authoritative.
 * The timeline is split into segments at those rows; each segment is
 * computed by walking backward from its stored anchor (so a computed
 * value can never drift past a stored one), and rows after the last
 * anchor walk forward from it. An account with no stored balances at
 * all gets a running total from zero at its first transaction.
 *
 * Input rows must be in account-timeline order: date asc, then
 * createdAt asc, then id asc (the same ordering the Accounts ledger
 * uses, reversed). The function is pure and order-trusting.
 */

export interface RunningBalanceInput {
  id: string;
  amountCents: number;
  isDebit: boolean;
  balanceCents: number | null;
}

export interface RunningBalanceResult {
  balanceAfterCents: number;
  /** "stored" when the row itself carries a statement balance. */
  source: "stored" | "computed";
}

export interface RunningBalances {
  byId: Map<string, RunningBalanceResult>;
  /** True when the account has at least one stored balance to anchor on. */
  anchored: boolean;
}

export interface ReconciliationMismatch {
  /** Row id of the earlier stored balance. */
  fromId: string;
  /** Row id of the later stored balance. */
  toId: string;
  /** Difference between the two stored balances (later − earlier). */
  storedDeltaCents: number;
  /** Sum of signed amounts strictly after fromId up to and including toId. */
  accumulatedCents: number;
  /** storedDeltaCents − accumulatedCents; nonzero means the statement
   * movement between the two anchors is not explained by the rows. */
  discrepancyCents: number;
}

/**
 * Statement-to-statement reconciliation: between two consecutive stored
 * balances, the accumulated signed movement of the rows in between
 * (including the later anchor row) must equal the difference of the
 * stored balances. Any segment where it does not is reported — that
 * means missing/extra rows or a wrong stored balance in that span.
 * Display is unaffected: anchors always show their stored value.
 */
export function findReconciliationMismatches(
  rows: RunningBalanceInput[],
  debitSign: DebitSign = -1,
): ReconciliationMismatch[] {
  const mismatches: ReconciliationMismatch[] = [];
  let prevAnchor = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].balanceCents === null) continue;
    if (prevAnchor >= 0) {
      let accumulated = 0;
      for (let j = prevAnchor + 1; j <= i; j++) accumulated += signedCents(rows[j], debitSign);
      const storedDelta = (rows[i].balanceCents as number) - (rows[prevAnchor].balanceCents as number);
      if (accumulated !== storedDelta) {
        mismatches.push({
          fromId: rows[prevAnchor].id,
          toId: rows[i].id,
          storedDeltaCents: storedDelta,
          accumulatedCents: accumulated,
          discrepancyCents: storedDelta - accumulated,
        });
      }
    }
    prevAnchor = i;
  }
  return mismatches;
}

/** +1 for credit cards (owed-positive), −1 for asset accounts. */
export type DebitSign = 1 | -1;

export function debitSignForKind(kind: string): DebitSign {
  return kind === "credit-card" ? 1 : -1;
}

function signedCents(row: RunningBalanceInput, debitSign: DebitSign): number {
  return row.isDebit ? debitSign * row.amountCents : -debitSign * row.amountCents;
}

export function computeRunningBalances(
  rows: RunningBalanceInput[],
  debitSign: DebitSign = -1,
): RunningBalances {
  const byId = new Map<string, RunningBalanceResult>();
  const anchorIdx = rows.flatMap((r, i) => (r.balanceCents !== null ? [i] : []));

  if (anchorIdx.length === 0) {
    let running = 0;
    for (const row of rows) {
      running += signedCents(row, debitSign);
      byId.set(row.id, { balanceAfterCents: running, source: "computed" });
    }
    return { byId, anchored: false };
  }

  // Segments ending at each anchor: walk backward from the stored value.
  let segmentStart = 0;
  for (const anchor of anchorIdx) {
    let balanceAfter = rows[anchor].balanceCents as number;
    byId.set(rows[anchor].id, { balanceAfterCents: balanceAfter, source: "stored" });
    for (let i = anchor - 1; i >= segmentStart; i--) {
      balanceAfter -= signedCents(rows[i + 1], debitSign);
      byId.set(rows[i].id, { balanceAfterCents: balanceAfter, source: "computed" });
    }
    segmentStart = anchor + 1;
  }

  // Tail after the last anchor: walk forward.
  let running = rows[anchorIdx[anchorIdx.length - 1]].balanceCents as number;
  for (let i = segmentStart; i < rows.length; i++) {
    running += signedCents(rows[i], debitSign);
    byId.set(rows[i].id, { balanceAfterCents: running, source: "computed" });
  }

  return { byId, anchored: true };
}
