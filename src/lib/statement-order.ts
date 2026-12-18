/**
 * True statement ordering for an account's transactions.
 *
 * Statements list transactions in the order they hit the account, and
 * each row's stored balance is the balance after that row. The
 * database has no explicit sequence, so ordering by (date,
 * created_at, id) puts rows in arbitrary order and the Balance
 * column appears not to chain.
 *
 * This module reconstructs the statement order from the balance
 * chain itself, globally per account. A stored row's required
 * previous balance is `balanceCents − signedAmount` (sign convention
 * per account kind, see running-balance.ts); the row chains exactly
 * when the current balance equals that value. Rows are indexed by
 * required previous balance, and the walk repeatedly follows the
 * link: candidates are the remaining rows whose required previous
 * balance equals the current balance, preferred in (date,
 * created_at, id) order.
 *
 * Global — not per-date — because statements order by posting date
 * while the stored `date` is the transaction date, so true statement
 * order interleaves nearby dates (a purchase transacted on the 6th
 * can post after purchases transacted on the 7th). To keep
 * coincidental far-away links out, a candidate's transaction date
 * must sit in a window around the current row's date: at most
 * WINDOW_DAYS before it and WINDOW_AFTER_DAYS after it.
 *
 * When several candidates compete, a bounded depth-first search
 * (node cap, memoised on used-set + balance + last date, bound
 * prune) maximises chained links over a local horizon, so a pick
 * that dead-ends is undone in favour of one that keeps the chain
 * alive. When no candidate exists — a genuine gap: missing rows or
 * a missing statement — the walk re-anchors at the earliest-date
 * remaining row, trying the earliest cluster of rows as anchors and
 * keeping whichever leads to the most chained links overall (scored
 * by simulating the rest of the walk), then continues from its
 * stored balance. Rows without a stored balance are placed where
 * they enable the next link (lookahead), otherwise merged in at
 * their date position.
 *
 * Pure and deterministic: same input rows always yield the same
 * order. Index-based candidate lookup keeps the common path linear
 * even for accounts with many thousands of rows.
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

/**
 * A candidate's transaction date may be at most this many days
 * before the current row's date. Posting lag interleaves nearby
 * dates, but a balance match weeks earlier is coincidence, not the
 * next statement line.
 */
const WINDOW_DAYS = 10;
/**
 * Fallback window, used only when no candidate sits inside
 * WINDOW_DAYS: monthly card statements can post a purchase five or
 * six weeks after its transaction date (Woolworths Money does),
 * so the true next line can lag that far behind the current row.
 */
const WINDOW_DAYS_FALLBACK = 62;
/**
 * A candidate's transaction date may be at most this many days
 * after the current row's date. Balances revisit values over the
 * years, so an unbounded future match is usually a later segment
 * coinciding, not the next line; a genuinely dormant account's next
 * row is still reached by re-anchoring at the earliest remaining
 * row, in the same position. The bound is generous because a
 * card's direct-debit payment can post seven or eight weeks after
 * the statement's last purchase.
 */
const WINDOW_AFTER_DAYS = 92;
/** Local search horizon: placements explored from one branch point. */
const DFS_HORIZON = 40;
/** Local search node cap; on exhaustion the best path found stands. */
const DFS_NODE_CAP = 20_000;
/**
 * Re-anchor candidates: rows dated within this span of the
 * earliest. Wide enough to include a segment head whose
 * transaction date lags the segment's first rows by a statement
 * cycle (an account-opening charge dated weeks after the first
 * purchases, say).
 */
const ANCHOR_CLUSTER_DAYS = 62;
/** Re-anchor candidates tried, best-preferred first. */
const MAX_ANCHORS = 16;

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

/** YYYY-MM-DD → whole days since the epoch (UTC), for window maths. */
function dateToDays(date: string): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

interface SearchOutcome {
  /** Baseline indices to place next, in order. */
  path: number[];
  /** Chain links the path makes (every move is a chain move). */
  chained: number;
  endBalance: number;
  endDays: number;
  /** The end state has a further chaining candidate. */
  continuation: boolean;
}

/** Mutable walk state; simulations run on clones. */
interface WalkState {
  used: boolean[];
  ordered: number[];
  current: number | null;
  lastDays: number;
  unusedStored: number;
  /** Chain links made so far (anchor placements do not count). */
  chained: number;
}

/**
 * Assign each row of ONE account its statement sequence. Rows may be
 * passed in any order. The balance chain decides the order globally;
 * dates only break ties, bound the candidate window, and choose
 * re-anchor points after genuine gaps.
 */
export function assignStatementSequence<T extends StatementOrderInput>(
  rows: T[],
  debitSign: DebitSign,
): StatementSequence<T> {
  const base = [...rows].sort(baselineCompare);
  const n = base.length;
  const days = base.map((r) => dateToDays(r.date));
  const signed = base.map((r) => signedCents(r, debitSign));
  const balance = base.map((r) => r.balanceCents);
  /** Required previous balance per row; null for balance-less rows. */
  const requiredPrev = base.map((_, i) =>
    balance[i] === null ? null : (balance[i] as number) - signed[i],
  );

  // Index stored rows by required previous balance. Bucket lists are
  // in baseline order, which is (date, created_at, id) — exactly the
  // candidate preference order.
  const buckets = new Map<number, number[]>();
  const storedList: number[] = [];
  const balanceLess: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const req = requiredPrev[i];
    if (req === null) {
      balanceLess.push(i);
    } else {
      storedList.push(i);
      const list = buckets.get(req);
      if (list) list.push(i);
      else buckets.set(req, [i]);
    }
  }

  const place = (state: WalkState, i: number, chainedLink: boolean): void => {
    state.used[i] = true;
    state.ordered.push(i);
    if (chainedLink) state.chained += 1;
    const bal = balance[i];
    if (bal !== null) {
      state.current = bal;
      state.unusedStored -= 1;
    } else {
      state.current = (state.current as number) + signed[i];
    }
    state.lastDays = days[i];
  };

  /**
   * Unused stored rows chaining from `cur` whose date is within the
   * window behind `fromDays`, in (date, created_at, id) order.
   */
  const candidates = (state: WalkState, cur: number, fromDays: number): number[] => {
    const list = buckets.get(cur);
    if (!list) return [];
    const near: number[] = [];
    const far: number[] = [];
    // Bucket lists are date-ascending, so the scan stops at the
    // window's far edge.
    for (const i of list) {
      if (days[i] > fromDays + WINDOW_AFTER_DAYS) break;
      if (state.used[i]) continue;
      if (days[i] >= fromDays - WINDOW_DAYS) near.push(i);
      else if (days[i] >= fromDays - WINDOW_DAYS_FALLBACK) far.push(i);
    }
    // Prefer the tight window; only when it is empty may a
    // long-lag posting be the true next line.
    return near.length > 0 ? near : far;
  };

  /**
   * Unused balance-less rows that enable the next link: applying the
   * row makes some stored row chain, with both dates in-window.
   */
  const enablers = (state: WalkState, cur: number, fromDays: number): number[] => {
    const out: number[] = [];
    for (const i of balanceLess) {
      if (state.used[i] || days[i] < fromDays - WINDOW_DAYS_FALLBACK) continue;
      if (candidates(state, cur + signed[i], days[i]).length > 0) out.push(i);
    }
    return out;
  };

  const hasContinuation = (state: WalkState, cur: number, fromDays: number): boolean =>
    candidates(state, cur, fromDays).length > 0 || enablers(state, cur, fromDays).length > 0;

  /**
   * Bounded depth-first search from a branch point: maximise chained
   * links over the next DFS_HORIZON placements. Moves are stored
   * candidates first, then balance-less enablers, each in preference
   * order; the first path achieving the best score stands, so the
   * result is deterministic. Leaves `state.used` exactly as found.
   */
  const searchFrom = (
    state: WalkState,
    startBalance: number,
    startDays: number,
    opts?: { horizon?: number; nodeCap?: number },
  ): SearchOutcome => {
    const horizon = opts?.horizon ?? DFS_HORIZON;
    const totalNodeCap = opts?.nodeCap ?? DFS_NODE_CAP;
    const path: number[] = [];
    // Incremental dual hash of the path, for memo keys: O(1) per
    // node instead of joining the whole path. Deterministic, so
    // output stays deterministic; a collision would only prune a
    // branch that might have chained further. The path determines
    // the current balance and last date, so the hash alone keys the
    // memo.
    const h1Stack: number[] = [0];
    const h2Stack: number[] = [0];
    const seen = new Map<string, number>();
    let nodes = 0;
    let aborted = false;
    const best: SearchOutcome = {
      path: [],
      chained: -1,
      endBalance: startBalance,
      endDays: startDays,
      continuation: false,
    };
    let bestStranded = Number.POSITIVE_INFINITY;
    // Balances the current path has passed through (start balance
    // first), parallel to path placements.
    const visitedBalances: number[] = [startBalance];

    /**
     * Rows this path passed by: unused stored rows whose required
     * previous balance is a balance the path visited (other than
     * the end balance, where they can still chain next) and whose
     * date sits in the path's window. Equal-and-opposite pairs form
     * balance cycles (+$5,175 → −$2,530 → −$2,645 returns to the
     * start balance); skipping the cycle still chains the full
     * horizon, but strands its rows until some later gap — each
     * stranded row is a future break, so paths are scored against
     * them.
     */
    const strandedCount = (cur: number, fromDays: number): number => {
      let stranded = 0;
      const counted = new Set<number>();
      for (const b of visitedBalances) {
        if (b === cur || counted.has(b)) continue;
        counted.add(b);
        const list = buckets.get(b);
        if (!list) continue;
        for (const i of list) {
          if (days[i] > fromDays + WINDOW_AFTER_DAYS) break;
          if (!state.used[i] && days[i] >= startDays - WINDOW_DAYS_FALLBACK) stranded += 1;
        }
      }
      return stranded;
    };

    const record = (cur: number, fromDays: number): void => {
      const chained = path.length;
      const stranded = strandedCount(cur, fromDays);
      const continuation = hasContinuation(state, cur, fromDays);
      const better =
        chained > best.chained ||
        (chained === best.chained && stranded < bestStranded) ||
        (chained === best.chained &&
          stranded === bestStranded &&
          continuation &&
          !best.continuation);
      if (better) {
        best.path = [...path];
        best.chained = chained;
        best.endBalance = cur;
        best.endDays = fromDays;
        best.continuation = continuation;
        bestStranded = stranded;
      }
    };

    /**
     * Can the chain return to `target` within a few steps from
     * `from`? A move that returns keeps its sibling candidates
     * chainable (the balance cycle case: +$5,175 → −$2,530 →
     * −$2,645 returns to the start balance, so the competing
     * −$4,439.26 still chains afterwards). Trying returning moves
     * first lets the first dive find a low-stranded path before
     * permutations in a stranding branch eat the node budget.
     * Caller marks the move itself used before calling.
     */
    const canReturn = (
      target: number,
      from: number,
      fromDays: number,
      depthLeft: number,
    ): boolean => {
      if (from === target) return true;
      if (depthLeft === 0) return false;
      for (const i of candidates(state, from, fromDays)) {
        state.used[i] = true;
        const bal = balance[i];
        const ok = canReturn(
          target,
          bal !== null ? bal : from + signed[i],
          days[i],
          depthLeft - 1,
        );
        state.used[i] = false;
        if (ok) return true;
      }
      return false;
    };

    /** Branch moves ordered returning-first (stable otherwise). */
    const orderMoves = (cur: number, fromDays: number, moves: number[]): number[] => {
      if (moves.length < 2) return moves;
      const scored = moves.map((i) => {
        state.used[i] = true;
        const bal = balance[i];
        const returns = canReturn(cur, bal !== null ? bal : cur + signed[i], days[i], 6);
        state.used[i] = false;
        return { i, returns };
      });
      scored.sort((a, b) => (a.returns ? 0 : 1) - (b.returns ? 0 : 1));
      return scored.map((s) => s.i);
    };

    let nodeCap = totalNodeCap;
    const dfs = (cur: number, fromDays: number): void => {
      if (aborted) return;
      nodes += 1;
      if (nodes > nodeCap) {
        aborted = true;
        return;
      }
      if (path.length >= horizon) {
        record(cur, fromDays);
        return;
      }
      // Bound prune: a full-horizon path stranding nothing cannot
      // be beaten; anything else might still tie on links and win
      // on stranded rows, so keep searching.
      if (best.chained >= horizon && bestStranded === 0) return;
      // Memo prune: this (path, balance, last date) state was
      // already reached with at least as many chained links.
      if (path.length >= 6) {
        const key = `${h1Stack[h1Stack.length - 1]},${h2Stack[h2Stack.length - 1]}`;
        const seenChained = seen.get(key);
        if (seenChained !== undefined && seenChained >= path.length) return;
        seen.set(key, path.length);
      }

      const moves = orderMoves(cur, fromDays, [
        ...candidates(state, cur, fromDays),
        ...enablers(state, cur, fromDays),
      ]);
      if (moves.length === 0) {
        record(cur, fromDays);
        return;
      }
      for (const i of moves) {
        state.used[i] = true;
        path.push(i);
        h1Stack.push((h1Stack[h1Stack.length - 1] * 1000003 + i + 1) % 1000000007);
        h2Stack.push((h2Stack[h2Stack.length - 1] * 1000033 + i + 1) % 1000000009);
        const bal = balance[i];
        const next = bal !== null ? bal : cur + signed[i];
        visitedBalances.push(next);
        dfs(next, days[i]);
        visitedBalances.pop();
        h1Stack.pop();
        h2Stack.pop();
        path.pop();
        state.used[i] = false;
        if (aborted) return;
      }
    };

    // Explore each root move under its own node budget: a single
    // shared cap lets the first branch's permutations starve the
    // competing candidates that the search exists to compare.
    const rootMoves = orderMoves(startBalance, startDays, [
      ...candidates(state, startBalance, startDays),
      ...enablers(state, startBalance, startDays),
    ]);
    if (rootMoves.length === 0) {
      record(startBalance, startDays);
    } else {
      nodeCap = Math.max(300, Math.floor(totalNodeCap / rootMoves.length));
      for (const i of rootMoves) {
        nodes = 0;
        aborted = false;
        state.used[i] = true;
        path.push(i);
        h1Stack.push((h1Stack[h1Stack.length - 1] * 1000003 + i + 1) % 1000000007);
        h2Stack.push((h2Stack[h2Stack.length - 1] * 1000033 + i + 1) % 1000000009);
        const bal = balance[i];
        const next = bal !== null ? bal : startBalance + signed[i];
        visitedBalances.push(next);
        dfs(next, days[i]);
        visitedBalances.pop();
        h1Stack.pop();
        h2Stack.pop();
        path.pop();
        state.used[i] = false;
        if (best.chained >= horizon && bestStranded === 0) break;
      }
    }
    if (best.chained < 0) {
      // No move existed at all (or the cap hit before any record).
      best.chained = 0;
      best.continuation = hasContinuation(state, startBalance, startDays);
    }
    return best;
  };

  /**
   * Re-anchor after a genuine gap (or at the start): try the
   * earliest cluster of remaining stored rows as anchors — chain
   * heads (whose required previous balance no remaining row ends
   * at) first, then (date, created_at, id). At the top level each
   * anchor is scored by the total chained links of a simulated
   * completion of the walk, so an earlier segment is never demoted
   * behind a later one that merely chains more before the next gap;
   * inside a simulation anchors are scored by their immediate path
   * to bound the cost.
   */
  const reAnchor = (state: WalkState, depth: number): void => {
    let earliestDays = Number.POSITIVE_INFINITY;
    for (const i of storedList) {
      if (!state.used[i]) {
        earliestDays = days[i];
        break;
      }
    }

    const remainingBalances = new Set<number>();
    const anchors: number[] = [];
    for (const i of storedList) {
      if (state.used[i]) continue;
      remainingBalances.add(balance[i] as number);
      if (days[i] <= earliestDays + ANCHOR_CLUSTER_DAYS) anchors.push(i);
    }
    const isHead = (i: number): boolean =>
      !remainingBalances.has(requiredPrev[i] as number);
    // Baseline-first cluster row: the plain re-anchor point.
    const earliestAnchor = anchors[0];
    anchors.sort((a, b) => (isHead(a) ? 0 : 1) - (isHead(b) ? 0 : 1) || a - b);
    // Every cluster row gets an immediate search: head detection
    // alone is not reliable, because a true segment head's opening
    // balance often equals some later row's balance (a card paid to
    // $0, say), so filtering to heads would exclude the real anchor.
    const tried = anchors.slice(0, MAX_ANCHORS);
    const outcomes = new Map<number, SearchOutcome>();
    let maxImmediate = -1;
    for (const anchor of tried) {
      state.used[anchor] = true;
      const outcome = searchFrom(
        state,
        balance[anchor] as number,
        days[anchor],
        depth >= 1 ? { horizon: 12, nodeCap: 600 } : undefined,
      );
      state.used[anchor] = false;
      outcomes.set(anchor, outcome);
      if (outcome.chained > maxImmediate) maxImmediate = outcome.chained;
      // A path chaining everything remaining cannot be beaten.
      if (outcome.chained >= state.unusedStored - 1) break;
    }

    let bestAnchor = tried[0];
    let bestOutcome: SearchOutcome | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const anchor of tried) {
      const outcome = outcomes.get(anchor);
      if (!outcome) break;
      let score = outcome.chained;
      // At the top level, score by total chained links over a
      // simulated completion — but only simulate anchors that can
      // plausibly win: the earliest row (an earlier segment must
      // never be demoted for chaining less before the next gap) and
      // those matching the best immediate path.
      const simulate =
        depth === 0 &&
        maxImmediate > 0 &&
        outcome.chained < state.unusedStored - 1 &&
        (anchor === earliestAnchor || outcome.chained === maxImmediate);
      if (simulate) {
        const sim: WalkState = {
          used: [...state.used],
          ordered: [],
          current: state.current,
          lastDays: state.lastDays,
          unusedStored: state.unusedStored,
          chained: 0,
        };
        place(sim, anchor, false);
        for (const i of outcome.path) place(sim, i, true);
        walk(sim, depth + 1);
        score = sim.chained;
      } else if (depth === 0 && outcome.chained < state.unusedStored - 1) {
        // Not simulated: cannot beat a simulated anchor's total,
        // which counts at least its own immediate links plus the
        // remainder's. Rank it below every simulated anchor.
        score = Number.NEGATIVE_INFINITY;
      }
      const better =
        bestOutcome === null ||
        score > bestScore ||
        (score === bestScore && outcome.continuation && !bestOutcome.continuation);
      if (better) {
        bestScore = score;
        bestAnchor = anchor;
        bestOutcome = outcome;
      }
    }

    place(state, bestAnchor, false);
    if (bestOutcome) {
      for (const i of bestOutcome.path) place(state, i, true);
    }
  };

  /** The chain walk: follow links until every stored row is placed. */
  const walk = (state: WalkState, depth: number): void => {
    while (state.unusedStored > 0) {
      if (state.current === null) {
        reAnchor(state, depth);
        continue;
      }
      const cands = candidates(state, state.current, state.lastDays);
      if (cands.length === 1) {
        place(state, cands[0], true);
        continue;
      }
      if (cands.length > 1) {
        // Simulations (depth ≥ 1) resolve branches with a small
        // search: enough to take balance cycles correctly (a greedy
        // pick strands them and the simulation drowns in
        // re-anchors), without paying full branch resolution per
        // simulated anchor.
        const outcome = searchFrom(
          state,
          state.current,
          state.lastDays,
          depth >= 1 ? { horizon: 12, nodeCap: 600 } : undefined,
        );
        if (outcome.path.length > 0) {
          for (const i of outcome.path) place(state, i, true);
        } else {
          place(state, cands[0], true);
        }
        continue;
      }
      const enabling = enablers(state, state.current, state.lastDays);
      if (enabling.length > 0) {
        place(state, enabling[0], true);
        continue;
      }
      // No link exists from here: a genuine gap in the statements.
      reAnchor(state, depth);
    }
  };

  const state: WalkState = {
    used: new Array<boolean>(n).fill(false),
    ordered: [],
    current: null,
    lastDays: 0,
    unusedStored: storedList.length,
    chained: 0,
  };
  walk(state, 0);

  // Balance-less rows the chain never placed go in at their date
  // position (after same-date rows, before later-dated ones).
  const leftovers = balanceLess.filter((i) => !state.used[i]);
  let finalIdx = state.ordered;
  if (leftovers.length > 0) {
    const merged: number[] = [];
    let li = 0;
    for (const i of state.ordered) {
      while (li < leftovers.length && days[leftovers[li]] < days[i]) {
        merged.push(leftovers[li]);
        li += 1;
      }
      merged.push(i);
    }
    while (li < leftovers.length) {
      merged.push(leftovers[li]);
      li += 1;
    }
    finalIdx = merged;
  }

  const ordered = finalIdx.map((i) => base[i]);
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

/**
 * Ascending display order within a single account: statement
 * sequence alone. Dates must not break ties here — statement order
 * interleaves nearby transaction dates (posting order), and sorting
 * by date first would tear the balance chain apart again.
 */
export function compareStatementSequence(
  a: { sequence: number },
  b: { sequence: number },
): number {
  return a.sequence - b.sequence;
}

// Statement ordering: global balance-chain sequence (see assignStatementSequence).
