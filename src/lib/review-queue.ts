import { isDirectionAllowed, type FlowType } from "./flow-types";
import { formatMoney } from "./format";
import { UNCATEGORISED } from "./holistic";
import { merchantKey } from "./merchant";
import { isUsablePatternKey, merchantPatternKey } from "./merchant-pattern";

/**
 * Pure logic for the Uncategorised review queue (/review): grouping
 * uncategorised transactions by merchant, sorting the queue, and deriving
 * evidence-based category suggestions from already-categorised rows.
 * Kept free of DB access so it can be unit-tested directly.
 */

/** Window event carrying the fresh uncategorised count after a review edit. */
export const REVIEW_COUNT_EVENT = "fd:uncategorised-count";

/**
 * Window event carrying a fresh merchant queue after an undo, so the
 * review page totals update in the same beat as the undo confirmation
 * instead of waiting for the server refresh. Detail: { items,
 * remaining, message } — the message replaces the merchant card's
 * apply confirmation.
 */
export const REVIEW_QUEUE_EVENT = "fd:review-queue";

export interface ReviewTxRow {
  id: string;
  date: string;
  description: string;
  merchant: string;
  amountCents: number;
  isDebit: boolean;
  accountId: string;
  accountSlug: string;
  accountName: string;
  hasSingleOverride: boolean;
}

export interface QueueAccount {
  slug: string;
  name: string;
  count: number;
}

export interface MerchantQueueItem {
  /** Pattern key grouping every reference-number variant of the merchant. */
  key: string;
  /** Most common raw merchant string in the group. */
  displayName: string;
  /** Distinct exact merchant keys folded into this pattern group. */
  variantCount: number;
  /** Distinct raw merchant strings in the group, most frequent first. */
  variantNames: string[];
  count: number;
  debitCents: number;
  creditCents: number;
  /** debitCents + creditCents — total dollars at stake. */
  absCents: number;
  minDate: string;
  maxDate: string;
  accounts: QueueAccount[];
  /** Up to 3 most recent transactions, for a quick look at the card. */
  samples: ReviewTxRow[];
  /** Up to 10 most recent transactions, previewed for single-row applies. */
  preview: ReviewTxRow[];
  /** Rows with a single override: merchant-scope applies skip these. */
  overrideCount: number;
  suggestion: Suggestion | null;
}

export type QueueSort = "amount" | "count" | "recent";

export function parseQueueSort(value: string | string[] | undefined): QueueSort {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "count" || v === "recent" ? v : "amount";
}

function byDateDesc(a: ReviewTxRow, b: ReviewTxRow): number {
  return b.date.localeCompare(a.date) || b.id.localeCompare(a.id);
}

/**
 * Group uncategorised rows by merchant pattern key (across accounts), so
 * reference-number variants of one merchant form a single queue item.
 */
export function groupUncategorised(rows: ReviewTxRow[]): MerchantQueueItem[] {
  const groups = new Map<string, ReviewTxRow[]>();
  for (const row of rows) {
    const key = merchantPatternKey(row.merchant);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  const items: MerchantQueueItem[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort(byDateDesc);
    const nameCounts = new Map<string, number>();
    const exactKeys = new Set<string>();
    const accountCounts = new Map<string, QueueAccount>();
    let debitCents = 0;
    let creditCents = 0;
    let overrideCount = 0;
    for (const row of list) {
      nameCounts.set(row.merchant, (nameCounts.get(row.merchant) ?? 0) + 1);
      exactKeys.add(merchantKey(row.merchant));
      const acct = accountCounts.get(row.accountSlug);
      if (acct) acct.count += 1;
      else accountCounts.set(row.accountSlug, { slug: row.accountSlug, name: row.accountName, count: 1 });
      if (row.isDebit) debitCents += row.amountCents;
      else creditCents += row.amountCents;
      if (row.hasSingleOverride) overrideCount += 1;
    }
    const variantNames = [...nameCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);
    const displayName = variantNames[0];
    const dates = list.map((r) => r.date).sort();
    items.push({
      key,
      displayName,
      variantCount: exactKeys.size,
      variantNames,
      count: list.length,
      debitCents,
      creditCents,
      absCents: debitCents + creditCents,
      minDate: dates[0],
      maxDate: dates[dates.length - 1],
      accounts: [...accountCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      samples: sorted.slice(0, 3),
      preview: sorted.slice(0, 10),
      overrideCount,
      suggestion: null,
    });
  }
  return items;
}

/** Sort the queue: biggest dollars first by default. Returns a new array. */
export function sortQueue(items: MerchantQueueItem[], sort: QueueSort): MerchantQueueItem[] {
  const sorted = [...items];
  if (sort === "count") {
    sorted.sort((a, b) => b.count - a.count || b.absCents - a.absCents || a.displayName.localeCompare(b.displayName));
  } else if (sort === "recent") {
    sorted.sort((a, b) => b.maxDate.localeCompare(a.maxDate) || b.absCents - a.absCents || a.displayName.localeCompare(b.displayName));
  } else {
    sorted.sort((a, b) => b.absCents - a.absCents || b.count - a.count || a.displayName.localeCompare(b.displayName));
  }
  return sorted;
}

export interface QueueTotals {
  merchants: number;
  transactions: number;
  absCents: number;
}

export function queueTotals(items: MerchantQueueItem[]): QueueTotals {
  return {
    merchants: items.length,
    transactions: items.reduce((sum, i) => sum + i.count, 0),
    absCents: items.reduce((sum, i) => sum + i.absCents, 0),
  };
}

export function totalsEqual(a: QueueTotals, b: QueueTotals): boolean {
  return a.merchants === b.merchants && a.transactions === b.transactions && a.absCents === b.absCents;
}

/**
 * Reconciliation state for server refresh payloads vs. the locally
 * updated queue.
 *
 * Refresh payloads carry no generation order: a payload generated
 * before the latest local apply/undo committed can arrive after a
 * newer payload (each apply/undo triggers its own router.refresh(),
 * and they race). A one-shot guard judged against the first payload
 * is therefore not enough — the stale payload may be the second or
 * third to arrive.
 *
 * Instead, track every totals value the queue has held this session:
 * `current` is what is on screen, `superseded` holds the totals of
 * every earlier local state (most recent last, bounded). The
 * invariant: a payload whose totals match a superseded state was
 * generated before the change that superseded it, so it must never
 * overwrite the current queue, no matter how many payloads arrive or
 * in what order. A payload matching `current` is the server caught
 * up (adopting it is harmless and picks up fresher rows/sort order);
 * a payload matching neither is an external change and wins, pushing
 * the previous current into `superseded` so payloads from before it
 * stay ignored. Superseded entries are NOT cleared when the server
 * catches up: a payload generated earlier can still arrive later,
 * and only the superseded set recognises it as stale.
 */
export interface QueueSyncState {
  /** Totals of the queue currently on screen. */
  current: QueueTotals;
  /** Totals of every earlier queue state this session, most recent last. */
  superseded: QueueTotals[];
}

/** How many superseded states to remember (refresh payloads lag by seconds, not dozens of edits). */
export const MAX_SUPERSEDED_TOTALS = 32;

export function createQueueSync(totals: QueueTotals): QueueSyncState {
  return { current: totals, superseded: [] };
}

function pushSuperseded(state: QueueSyncState, next: QueueTotals): QueueTotals[] {
  if (totalsEqual(state.current, next)) return state.superseded;
  const kept = state.superseded.filter((t) => !totalsEqual(t, next) && !totalsEqual(t, state.current));
  kept.push(state.current);
  return kept.slice(-MAX_SUPERSEDED_TOTALS);
}

/**
 * Record a local queue change (apply, single-row apply, undo event):
 * the previous totals become superseded, so any in-flight payload
 * still carrying them is recognised as stale whenever it arrives.
 */
export function recordLocalQueueChange(state: QueueSyncState, next: QueueTotals): QueueSyncState {
  if (totalsEqual(state.current, next)) return state;
  return { current: next, superseded: pushSuperseded(state, next) };
}

/**
 * Judge a fresh server queue against the sync state. Returns the next
 * state and whether the payload should replace the on-screen queue.
 */
export function reconcileServerQueue(
  state: QueueSyncState,
  incoming: QueueTotals,
): { state: QueueSyncState; adopt: boolean } {
  if (totalsEqual(incoming, state.current)) return { state, adopt: true };
  if (state.superseded.some((t) => totalsEqual(t, incoming))) return { state, adopt: false };
  return { state: recordLocalQueueChange(state, incoming), adopt: true };
}

/**
 * The same supersession discipline for the nav badge's uncategorised
 * count, which is fed by three racing sources: count events from
 * apply/undo responses (immediate, authoritative), the server layout
 * prop refreshed by router.refresh() (can be a stale payload), and a
 * fetch on navigation (can resolve late). Event-driven values are
 * local changes; prop/fetch values reconcile against them, so a
 * stale post-apply count arriving after an undo cannot revert the
 * badge.
 */
export interface CountSyncState {
  /** Count currently shown, or null before the first known value. */
  current: number | null;
  /** Counts the badge has held earlier this session, most recent last. */
  superseded: number[];
}

export function createCountSync(count: number | null): CountSyncState {
  return { current: count, superseded: [] };
}

export function recordLocalCountChange(state: CountSyncState, next: number): CountSyncState {
  if (state.current === next) return state;
  const superseded =
    state.current === null
      ? state.superseded
      : [...state.superseded.filter((c) => c !== next && c !== state.current), state.current].slice(
          -MAX_SUPERSEDED_TOTALS,
        );
  return { current: next, superseded };
}

export function reconcileServerCount(
  state: CountSyncState,
  incoming: number,
): { state: CountSyncState; adopt: boolean } {
  if (state.current === null) return { state: { current: incoming, superseded: state.superseded }, adopt: true };
  if (incoming === state.current) return { state, adopt: true };
  if (state.superseded.includes(incoming)) return { state, adopt: false };
  return { state: recordLocalCountChange(state, incoming), adopt: true };
}

/**
 * The grey totals line under the "Review uncategorised" heading. Derived
 * from the same queue totals the progress header uses, so every visible
 * count moves in the same render after an apply/undo.
 */
export function reviewSubheading(totals: QueueTotals): string {
  return `${totals.transactions.toLocaleString()} transaction(s) · ${totals.merchants.toLocaleString()} merchant(s) · ${formatMoney(totals.absCents)}`;
}

/** Session progress: fraction of the starting transaction count cleared. */
export function reviewProgress(startTransactions: number, remainingTransactions: number): number {
  if (startTransactions <= 0) return 1;
  const done = startTransactions - remainingTransactions;
  return Math.min(1, Math.max(0, done / startTransactions));
}

/** Per-account uncategorised counts, derived from queue items. */
export function queueByAccount(items: MerchantQueueItem[]): QueueAccount[] {
  const bySlug = new Map<string, QueueAccount>();
  for (const item of items) {
    for (const acct of item.accounts) {
      const existing = bySlug.get(acct.slug);
      if (existing) existing.count += acct.count;
      else bySlug.set(acct.slug, { ...acct });
    }
  }
  return [...bySlug.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ */
/* Queue filtering and selection                                       */
/* ------------------------------------------------------------------ */

export type QueueFilter = "all" | "pending" | "skipped";

/** Items visible under a queue filter ("pending" = not skipped). */
export function visibleQueueItems(
  items: MerchantQueueItem[],
  filter: QueueFilter,
  skipped: ReadonlySet<string>,
): MerchantQueueItem[] {
  if (filter === "skipped") return items.filter((i) => skipped.has(i.key));
  if (filter === "pending") return items.filter((i) => !skipped.has(i.key));
  return items;
}

/** First visible merchant key under a filter, or null when the filter is empty. */
export function firstVisibleKey(
  items: MerchantQueueItem[],
  filter: QueueFilter,
  skipped: ReadonlySet<string>,
): string | null {
  return visibleQueueItems(items, filter, skipped)[0]?.key ?? null;
}

/**
 * Pick the merchant to show after `fromKey` leaves the visible list (an
 * apply cleared it, or it no longer matches the filter): the next visible
 * merchant after it in the old order, preferring unskipped ones, else the
 * first visible merchant.
 */
export function nextVisibleKey(
  oldKeys: string[],
  fromKey: string,
  visibleItems: MerchantQueueItem[],
  skipped: ReadonlySet<string>,
): string | null {
  const visibleKeys = new Set(visibleItems.map((i) => i.key));
  const pos = oldKeys.indexOf(fromKey);
  const after = oldKeys.slice(pos + 1).filter((k) => visibleKeys.has(k));
  return after.find((k) => !skipped.has(k)) ?? after[0] ?? visibleItems[0]?.key ?? null;
}

/* ------------------------------------------------------------------ */
/* Synchronous queue updates after an apply                            */
/* ------------------------------------------------------------------ */

/** What a merchant apply changed, as reported by the server. */
export interface MerchantApplyOutcome {
  changedIds: string[];
  changedDebitCents: number;
  changedCreditCents: number;
  changedByAccount: { slug: string; count: number; debitCents: number; creditCents: number }[];
}

function rebuildItem(item: MerchantQueueItem, remainingPreview: ReviewTxRow[]): MerchantQueueItem {
  // Dates are only exact when the preview held every row; otherwise keep
  // the old range and let the server refresh reconcile it.
  const hadAllRows = item.count <= item.preview.length;
  const dates = remainingPreview.map((r) => r.date).sort();
  return {
    ...item,
    preview: remainingPreview,
    samples: item.samples.filter((r) => remainingPreview.some((p) => p.id === r.id)),
    ...(hadAllRows && dates.length > 0 ? { minDate: dates[0], maxDate: dates[dates.length - 1] } : {}),
  };
}

/**
 * Fold a merchant-apply outcome into the queue so totals update in the
 * same render as the confirmation message: subtract the changed rows
 * (amounts and per-account counts come from the server, so this is exact,
 * not an estimate), dropping the merchant when nothing remains. Rows
 * skipped for a single override stay in the queue.
 */
export function applyMerchantOutcome(
  items: MerchantQueueItem[],
  key: string,
  outcome: MerchantApplyOutcome,
): MerchantQueueItem[] {
  const changedIds = new Set(outcome.changedIds);
  const result: MerchantQueueItem[] = [];
  for (const item of items) {
    if (item.key !== key) {
      result.push(item);
      continue;
    }
    const count = item.count - outcome.changedIds.length;
    if (count <= 0) continue;
    const debitCents = item.debitCents - outcome.changedDebitCents;
    const creditCents = item.creditCents - outcome.changedCreditCents;
    const accounts = item.accounts
      .map((acct) => {
        const changed = outcome.changedByAccount.find((c) => c.slug === acct.slug);
        return changed ? { ...acct, count: acct.count - changed.count } : acct;
      })
      .filter((acct) => acct.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    result.push({
      ...rebuildItem(item, item.preview.filter((r) => !changedIds.has(r.id))),
      count,
      debitCents,
      creditCents,
      absCents: debitCents + creditCents,
      accounts,
    });
  }
  return result;
}

/**
 * Remove one transaction (single-scope apply) from its merchant's queue
 * item. The row's amount/account come from the item preview, where the
 * single-apply button was rendered, so the subtraction is exact.
 */
export function removeTransactionFromQueue(
  items: MerchantQueueItem[],
  key: string,
  transactionId: string,
): MerchantQueueItem[] {
  const result: MerchantQueueItem[] = [];
  for (const item of items) {
    if (item.key !== key) {
      result.push(item);
      continue;
    }
    const tx = item.preview.find((r) => r.id === transactionId);
    const count = item.count - 1;
    if (count <= 0) continue;
    const debitCents = item.debitCents - (tx?.isDebit ? tx.amountCents : 0);
    const creditCents = item.creditCents - (tx && !tx.isDebit ? tx.amountCents : 0);
    const accounts = item.accounts
      .map((acct) => (tx && acct.slug === tx.accountSlug ? { ...acct, count: acct.count - 1 } : acct))
      .filter((acct) => acct.count > 0);
    result.push({
      ...rebuildItem(item, item.preview.filter((r) => r.id !== transactionId)),
      count,
      debitCents,
      creditCents,
      absCents: debitCents + creditCents,
      accounts,
      overrideCount: item.overrideCount - (tx?.hasSingleOverride ? 1 : 0),
    });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Suggestions from categorised evidence                               */
/* ------------------------------------------------------------------ */

export interface EvidenceRow {
  merchant: string;
  categoryName: string;
  count: number;
}

export interface MerchantEvidence {
  key: string;
  displayName: string;
  total: number;
  byCategory: Record<string, number>;
}

export interface Suggestion {
  categoryName: string;
  /** The categorised merchant variant the evidence came from. */
  evidenceMerchant: string;
  /** Categorised rows supporting the suggested category. */
  evidenceCount: number;
  /** All categorised rows for that variant (or pattern, for pattern matches). */
  totalEvidence: number;
  match: "exact" | "pattern" | "contains" | "tokens";
}

/** Aggregate categorised (merchant, category, count) rows by merchant key. */
export function buildEvidence(rows: EvidenceRow[]): MerchantEvidence[] {
  return buildEvidenceBy(rows, merchantKey);
}

/**
 * Aggregate categorised rows by pattern key, so every reference-number
 * variant of a merchant contributes to one evidence pool.
 */
export function buildPatternEvidence(rows: EvidenceRow[]): MerchantEvidence[] {
  return buildEvidenceBy(rows, merchantPatternKey);
}

function buildEvidenceBy(rows: EvidenceRow[], keyOf: (merchant: string) => string): MerchantEvidence[] {
  const byKey = new Map<string, MerchantEvidence & { nameCounts: Map<string, number> }>();
  for (const row of rows) {
    if (row.categoryName === UNCATEGORISED || row.count <= 0) continue;
    const key = keyOf(row.merchant);
    let ev = byKey.get(key);
    if (!ev) {
      ev = { key, displayName: row.merchant, total: 0, byCategory: {}, nameCounts: new Map() };
      byKey.set(key, ev);
    }
    ev.total += row.count;
    ev.byCategory[row.categoryName] = (ev.byCategory[row.categoryName] ?? 0) + row.count;
    ev.nameCounts.set(row.merchant, (ev.nameCounts.get(row.merchant) ?? 0) + row.count);
  }
  return [...byKey.values()].map(({ nameCounts, ...ev }) => ({
    ...ev,
    displayName: [...nameCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
  }));
}

const TOKEN_STOP = new Set(["PTY", "LTD", "THE", "AND", "COM", "AU", "AUS", "AUSTRALIA", "INC", "PTYLTD"]);

function tokensOf(key: string): Set<string> {
  return new Set(key.split(" ").filter((t) => t.length >= 3 && !TOKEN_STOP.has(t)));
}

function stripped(key: string): string {
  return key.replace(/[^A-Z0-9]/g, "");
}

type MatchKind = Suggestion["match"];
const MATCH_RANK: Record<MatchKind, number> = { exact: 4, pattern: 3, contains: 2, tokens: 1 };

function matchKind(targetKey: string, evidenceKey: string): MatchKind | null {
  if (targetKey === evidenceKey) return "exact";
  const t = stripped(targetKey);
  const e = stripped(evidenceKey);
  // Space-insensitive containment catches OCR-concatenated variants such as
  // "TOAFSHNOMAFSHNOM" vs "AFSH NOM", mirroring the import categoriser's
  // description-contains rule (minimum length guards against noise).
  if (e.length >= 5 && t.length >= 5 && (t.includes(e) || e.includes(t))) return "contains";
  const tTokens = tokensOf(targetKey);
  const eTokens = tokensOf(evidenceKey);
  if (tTokens.size === 0 || eTokens.size === 0) return null;
  const shared = [...tTokens].filter((tok) => eTokens.has(tok));
  if (shared.length === 0 || !shared.some((tok) => tok.length >= 4)) return null;
  const jaccard = shared.length / new Set([...tTokens, ...eTokens]).size;
  return jaccard >= 0.5 ? "tokens" : null;
}

/**
 * Suggest a category for an uncategorised merchant pattern from
 * categorised evidence: exact merchant-key matches first, then
 * pattern-level evidence (categorised rows sharing the pattern key),
 * then space-insensitive containment, then strong token overlap. A
 * suggestion is only made when the evidence has a strict-majority
 * category (at least 2 supporting rows, or 1 for an exact key match).
 * No evidence -> null, never a guess.
 */
export function suggestForMerchant(
  key: string,
  evidence: MerchantEvidence[],
  patternEvidence: MerchantEvidence[] = [],
): Suggestion | null {
  const candidates: (Suggestion & { rank: number })[] = [];
  const consider = (ev: MerchantEvidence, match: MatchKind) => {
    const ranked = Object.entries(ev.byCategory).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const [topCategory, topCount] = ranked[0];
    const tied = ranked.length > 1 && ranked[1][1] === topCount;
    if (tied) return;
    const strictMajority = topCount * 2 > ev.total;
    const enoughRows = topCount >= 2 || match === "exact";
    if (!strictMajority || !enoughRows) return;
    candidates.push({
      categoryName: topCategory,
      evidenceMerchant: ev.displayName,
      evidenceCount: topCount,
      totalEvidence: ev.total,
      match,
      rank: MATCH_RANK[match],
    });
  };
  for (const ev of evidence) {
    const match = matchKind(key, ev.key);
    if (match) consider(ev, match);
  }
  if (isUsablePatternKey(key)) {
    for (const ev of patternEvidence) {
      if (ev.key === key) consider(ev, "pattern");
    }
  }
  const best = candidates.sort(
    (a, b) => b.rank - a.rank || b.evidenceCount - a.evidenceCount || b.totalEvidence - a.totalEvidence,
  )[0];
  if (!best) return null;
  return {
    categoryName: best.categoryName,
    evidenceMerchant: best.evidenceMerchant,
    evidenceCount: best.evidenceCount,
    totalEvidence: best.totalEvidence,
    match: best.match,
  };
}

/** Attach suggestions to queue items (mutates copies, returns new array). */
export function attachSuggestions(
  items: MerchantQueueItem[],
  evidence: MerchantEvidence[],
  patternEvidence: MerchantEvidence[] = [],
  categoryFlows?: Map<string, FlowType>,
): MerchantQueueItem[] {
  return items.map((item) => {
    const suggestion = suggestForMerchant(item.key, evidence, patternEvidence);
    // Direction rule: drop a suggestion the group's rows cannot take
    // (a mixed-direction group needs a both-directions category).
    if (suggestion && categoryFlows) {
      const flow = categoryFlows.get(suggestion.categoryName);
      if (flow) {
        const hasDebit = item.debitCents > 0;
        const hasCredit = item.creditCents > 0;
        const ok =
          (!hasDebit || isDirectionAllowed(suggestion.categoryName, flow, true)) &&
          (!hasCredit || isDirectionAllowed(suggestion.categoryName, flow, false));
        if (!ok) return { ...item, suggestion: null };
      }
    }
    return { ...item, suggestion };
  });
}
