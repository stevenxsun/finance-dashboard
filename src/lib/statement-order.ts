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
 * search for the ordering that chains the most rows — a row chains
 * when its stored balance equals the current balance plus its signed
 * amount (sign convention per account kind, see running-balance.ts).
 * The search is depth-first with backtracking: chaining candidates
 * are tried in (created_at, id) order, and a pick that dead-ends is
 * undone in favour of the next candidate, so days where two rows
 * both chain from the opening balance but only one leads to a full
 * chain still order correctly. The search is bounded (node cap
 * scaled to the group size, memoised on remaining-rows + balance);
 * on cap exhaustion it falls back to plain greedy chaining. Where
 * the chain breaks — a missing row, as in the seven known
 * seed-export gaps — the date is re-anchored from the candidate
 * first row that chains the rest of the day best, and any row that
 * still cannot chain falls back to (created_at, id) order,
 * continuing from its stored balance. Rows without a stored balance
 * are placed by lookahead when they enable the next chain link,
 * otherwise in (created_at, id) order.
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
 * Backtracking search for the ordering of one date's rows (already
 * in baseline order) that maximises chained links from a known
 * starting balance. Depth-first: chaining candidates — stored rows
 * whose balance equals current + signed amount, then balance-less
 * rows that enable the next link by lookahead — are tried in
 * baseline order; at a dead end (no chaining candidate) every
 * remaining row is tried as a fallback placement, continuing from
 * its stored balance. The first complete ordering found is exactly
 * the greedy one; later orderings replace it only with strictly
 * fewer fallbacks, so output is deterministic.
 *
 * Bounded: a node-visit cap scaled to the group size, memoisation
 * on (remaining rows, current balance), and a bound prune (a branch
 * that cannot beat the best chained count so far is cut). Returns
 * null on cap exhaustion; the caller then falls back to greedy
 * chainFrom. A full chain (zero fallbacks) exits immediately.
 */
function searchChain<T extends StatementOrderInput>(
  rows: T[],
  startBalance: number,
  debitSign: DebitSign,
): ChainResult<T> | null {
  const n = rows.length;
  const nodeCap = 500 + 100 * n * n;
  const signed = rows.map((r) => signedCents(r, debitSign));
  const used = new Array<boolean>(n).fill(false);
  const path: number[] = [];
  const seen = new Map<string, number>();
  let nodes = 0;
  let aborted = false;
  const best: { path: number[] | null; fallbacks: number } = {
    path: null,
    fallbacks: Number.POSITIVE_INFINITY,
  };

  const dfs = (current: number, fallbacks: number): void => {
    if (aborted || best.fallbacks === 0) return;
    nodes += 1;
    if (nodes > nodeCap) {
      aborted = true;
      return;
    }
    if (path.length === n) {
      if (fallbacks < best.fallbacks) {
        best.fallbacks = fallbacks;
        best.path = [...path];
      }
      return;
    }
    const remaining = n - path.length;
    const chainedSoFar = path.length - fallbacks;
    // Bound prune: even chaining every remaining row cannot beat
    // the best ordering found so far.
    if (chainedSoFar + remaining <= n - best.fallbacks) return;
    // Memo prune: this (remaining, balance) state was already
    // reached with at least as many chained links; its continuations
    // were explored under a weaker-or-equal bound.
    let key = `${current}|`;
    for (let i = 0; i < n; i += 1) if (!used[i]) key += `${i},`;
    const seenChained = seen.get(key);
    if (seenChained !== undefined && seenChained >= chainedSoFar) return;
    seen.set(key, chainedSoFar);

    // Chaining candidates in baseline order: stored exact matches
    // first (greedy's priority), then balance-less lookahead rows.
    const chainedMoves: number[] = [];
    for (let i = 0; i < n; i += 1) {
      if (used[i]) continue;
      const balance = rows[i].balanceCents;
      if (balance !== null && current + signed[i] === balance) chainedMoves.push(i);
    }
    for (let i = 0; i < n; i += 1) {
      if (used[i] || rows[i].balanceCents !== null) continue;
      for (let j = 0; j < n; j += 1) {
        if (j === i || used[j]) continue;
        const other = rows[j].balanceCents;
        if (other !== null && current + signed[i] + signed[j] === other) {
          chainedMoves.push(i);
          break;
        }
      }
    }
    const isFallback = chainedMoves.length === 0;
    const moves = isFallback
      ? rows.flatMap((_, i) => (used[i] ? [] : [i]))
      : chainedMoves;
    for (const i of moves) {
      used[i] = true;
      path.push(i);
      const balance = rows[i].balanceCents;
      dfs(balance !== null ? balance : current + signed[i], fallbacks + (isFallback ? 1 : 0));
      path.pop();
      used[i] = false;
      if (aborted || best.fallbacks === 0) return;
    }
  };

  dfs(startBalance, 0);
  if (aborted || best.path === null) return null;
  const ordered = best.path.map((i) => rows[i]);
  let current = startBalance;
  for (const r of ordered) {
    current = r.balanceCents !== null ? r.balanceCents : current + signedCents(r, debitSign);
  }
  return { ordered, endBalance: current, fallbacks: best.fallbacks };
}

/**
 * Chain one date's rows from a starting balance: backtracking
 * search when the start is known, greedy chainFrom when it is not
 * (nothing can chain from an unknown balance until a stored row is
 * placed, and that case only arises when no row has a balance) or
 * when the search exhausts its node cap.
 */
function chainBest<T extends StatementOrderInput>(
  rows: T[],
  startBalance: number | null,
  debitSign: DebitSign,
): ChainResult<T> {
  if (startBalance === null) return chainFrom(rows, null, debitSign);
  return searchChain(rows, startBalance, debitSign) ?? chainFrom(rows, startBalance, debitSign);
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
    prevBalance !== null ? chainBest(rows, prevBalance, debitSign) : null;
  if (best && best.fallbacks === 0) return best;
  for (const candidate of rows) {
    if (candidate.balanceCents === null) continue;
    const start = candidate.balanceCents - signedCents(candidate, debitSign);
    if (prevBalance !== null && start === prevBalance) continue;
    const attempt = chainBest(rows, start, debitSign);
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
