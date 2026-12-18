/**
 * True statement ordering for an account's transactions.
 *
 * Statements list same-day transactions in the order they hit the
 * account, and each row's stored balance is the balance after that
 * row. The database has no explicit within-day sequence, so ordering
 * by (date, created_at, id) puts same-day rows in arbitrary order and
 * the Balance column appears not to chain.
 *
 * This module reconstructs the statement order from the balance chain
 * itself: within each date, starting from the previous row's balance,
 * repeatedly pick the remaining row whose stored balance equals the
 * current balance plus its signed amount (sign convention per account
 * kind, see running-balance.ts). Ambiguous matches (identical
 * amount + balance) resolve in (created_at, id) order. Where the
 * chain breaks — a missing row, as in the seven known seed-export
 * gaps — the date is re-anchored from the candidate first row that
 * chains the rest of the day best, and any row that still cannot
 * chain falls back to (created_at, id) order, continuing from its
 * stored balance. Rows without a stored balance are placed by
 * lookahead when they enable the next chain link, otherwise in
 * (created_at, id) order.
 *
 * Pure and deterministic: same input rows always yield the same order.
 */

import type { DebitSign } from "./running-balance";

export interface StatementOrderInput {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  amountCents: number;
  isDebit: boolean;
  balanceCents: number | null;
  createdAt: Date | string;
}

export interface StatementSequence<T> {
  /** Rows in ascending statement order (oldest first). */
  ordered: T[];
  /** Per-account statement position, 0-based, ascending. */
  sequenceById: Map<string, number>;
}

export type SortDirection = "asc" | "desc";

/** URL `sort` param: only "asc" (oldest first) opts out of the default. */
export function parseSortDirection(value: string | null | undefined): SortDirection {
  return value === "asc" ? "asc" : "desc";
}

function createdAtMs(row: StatementOrderInput): number {
  const t = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.parse(row.createdAt);
  return Number.isNaN(t) ? 0 : t;
}

/** Baseline order used for grouping and tie-breaking: date, created_at, id. */
function baselineCompare(a: StatementOrderInput, b: StatementOrderInput): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const dt = createdAtMs(a) - createdAtMs(b);
  if (dt !== 0) return dt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function signedCents(row: StatementOrderInput, debitSign: DebitSign): number {
  return row.isDebit ? debitSign * row.amountCents : -debitSign * row.amountCents;
}

interface ChainResult<T> {
  ordered: T[];
  endBalance: number | null;
  /** Rows emitted without a verified chain link. */
  fallbacks: number;
}

/**
 * Greedily chain one date's rows (already in baseline order) from a
 * known starting balance. A row chains when its stored balance equals
 * current + signed amount. A row without a stored balance chains by
 * lookahead when applying it makes some stored-balance row chain
 * next. Anything else falls back to baseline order.
 */
function chainFrom<T extends StatementOrderInput>(
  rows: T[],
  startBalance: number | null,
  debitSign: DebitSign,
): ChainResult<T> {
  const remaining = [...rows];
  const ordered: T[] = [];
  let current = startBalance;
  let fallbacks = 0;
  while (remaining.length > 0) {
    let idx = -1;
    if (current !== null) {
      const cur = current;
      idx = remaining.findIndex(
        (r) => r.balanceCents !== null && cur + signedCents(r, debitSign) === r.balanceCents,
      );
      if (idx === -1) {
        idx = remaining.findIndex(
          (r) =>
            r.balanceCents === null &&
            remaining.some(
              (o) =>
                o !== r &&
                o.balanceCents !== null &&
                cur + signedCents(r, debitSign) + signedCents(o, debitSign) === o.balanceCents,
            ),
        );
      }
    }
    if (idx === -1) {
      idx = 0;
      fallbacks += 1;
    }
    const [row] = remaining.splice(idx, 1);
    ordered.push(row);
    current =
      row.balanceCents !== null
        ? row.balanceCents
        : current !== null
          ? current + signedCents(row, debitSign)
          : null;
  }
  return { ordered, endBalance: current, fallbacks };
}

/**
 * Order one date's rows. Prefer chaining from the previous date's
 * closing balance; if that leaves fallbacks (chain break at the date
 * boundary, e.g. a missing row), try re-anchoring the day from each
 * candidate first row and keep whichever chains best. Continuity
 * wins ties.
 */
function orderDateGroup<T extends StatementOrderInput>(
  rows: T[],
  prevBalance: number | null,
  debitSign: DebitSign,
): ChainResult<T> {
  let best: ChainResult<T> | null =
    prevBalance !== null ? chainFrom(rows, prevBalance, debitSign) : null;
  if (best && best.fallbacks === 0) return best;
  for (const candidate of rows) {
    if (candidate.balanceCents === null) continue;
    const start = candidate.balanceCents - signedCents(candidate, debitSign);
    if (prevBalance !== null && start === prevBalance) continue;
    const attempt = chainFrom(rows, start, debitSign);
    if (!best || attempt.fallbacks < best.fallbacks) best = attempt;
    if (best.fallbacks === 0) break;
  }
  return best ?? chainFrom(rows, null, debitSign);
}

/**
 * Assign each row of ONE account its statement sequence. Rows may be
 * passed in any order. Dates ascend; within a date the balance chain
 * decides; the closing balance carries into the next date.
 */
export function assignStatementSequence<T extends StatementOrderInput>(
  rows: T[],
  debitSign: DebitSign,
): StatementSequence<T> {
  const baseline = [...rows].sort(baselineCompare);
  const ordered: T[] = [];
  let prevBalance: number | null = null;
  let i = 0;
  while (i < baseline.length) {
    let j = i + 1;
    while (j < baseline.length && baseline[j].date === baseline[i].date) j += 1;
    const result: ChainResult<T> = orderDateGroup(baseline.slice(i, j), prevBalance, debitSign);
    ordered.push(...result.ordered);
    prevBalance = result.endBalance;
    i = j;
  }
  const sequenceById = new Map<string, number>();
  ordered.forEach((row, index) => sequenceById.set(row.id, index));
  return { ordered, sequenceById };
}

export interface DisplayOrderKey {
  date: string;
  /** Stable per-account key (account name) grouping same-date rows. */
  accountKey: string;
  /** Per-account statement sequence from assignStatementSequence. */
  sequence: number;
}

/**
 * Ascending display order across accounts: by date, then account,
 * then statement sequence — so each account's same-day rows stay
 * contiguous in statement order. Newest-first display is the exact
 * reverse, which keeps every account's balances chaining
 * bottom-to-top.
 */
export function compareDisplayOrder(a: DisplayOrderKey, b: DisplayOrderKey): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.accountKey !== b.accountKey) return a.accountKey < b.accountKey ? -1 : 1;
  return a.sequence - b.sequence;
}
