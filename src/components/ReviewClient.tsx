"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import UndoButton from "@/components/UndoButton";
import CategoryPicker from "@/components/CategoryPicker";
import { FLOW_TYPES, FLOW_TYPE_LABELS, FLOW_TYPE_SHORT_LABELS, type FlowType } from "@/lib/flow-types";
import { formatMoney, formatSigned } from "@/lib/format";
import {
  REVIEW_COUNT_EVENT,
  REVIEW_QUEUE_EVENT,
  applyMerchantOutcome,
  createQueueSync,
  firstVisibleKey,
  nextVisibleKey,
  queueByAccount,
  queueTotals,
  reconcileServerQueue,
  recordLocalQueueChange,
  removeTransactionFromQueue,
  reviewProgress,
  reviewSubheading,
  visibleQueueItems,
  type MerchantQueueItem,
  type QueueFilter,
  type QueueSort,
  type QueueSyncState,
  type QueueTotals,
} from "@/lib/review-queue";

const SESSION_KEY = "fd-review-session-v1";

interface ReviewCategory {
  id: string;
  name: string;
  flowType: FlowType;
}

interface Session {
  startMerchants: number;
  startTransactions: number;
  startAbsCents: number;
  skipped: string[];
}

interface Props {
  items: MerchantQueueItem[];
  categories: ReviewCategory[];
  totals: QueueTotals;
  byAccount: { slug: string; name: string; count: number }[];
  sort: QueueSort;
  /** Server-rendered mode/sort nav, shown between the heading and the queue. */
  children?: ReactNode;
}

function dispatchCount(count: number) {
  window.dispatchEvent(new CustomEvent<number>(REVIEW_COUNT_EVENT, { detail: count }));
}

export default function ReviewClient({ items, categories, totals: initialTotals, sort, children }: Props) {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  // Local queue state: updated synchronously from apply/undo responses so
  // totals move in the same render as the confirmation message, then
  // reconciled with fresh server props after router.refresh().
  const [queue, setQueue] = useState<MerchantQueueItem[]>(items);
  const [currentKey, setCurrentKey] = useState<string | null>(items[0]?.key ?? null);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [categoryValue, setCategoryValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const prefillKeyRef = useRef<string | null>(null);
  // Tracks the on-screen totals plus every superseded totals value, so
  // props reconciliation can recognise a stale in-flight refresh
  // payload (generated before a local apply/undo committed) whenever
  // it arrives — payloads race, so this must not be a one-shot guard.
  const syncRef = useRef<QueueSyncState>(createQueueSync(queueTotals(items)));

  // Derived inline on every render (cheap at queue scale) so the
  // subheading, progress totals and account chips always come from the
  // same queue snapshot and can never lag one another.
  const totals = queueTotals(queue);
  const byAccount = queueByAccount(queue);

  // Reconcile with server props after a refresh (new sort, new data).
  // A payload carrying superseded totals predates a local apply/undo
  // and is ignored; adopting it would resurrect the pre-change queue
  // over the current one.
  useEffect(() => {
    const result = reconcileServerQueue(syncRef.current, queueTotals(items));
    syncRef.current = result.state;
    if (result.adopt) setQueue(items);
  }, [items]);

  // Undo responses carry a fresh queue; adopt it immediately. The undo
  // confirmation replaces any apply confirmation still on the card.
  useEffect(() => {
    function onQueue(event: Event) {
      const detail = (event as CustomEvent<{ items?: MerchantQueueItem[]; message?: string }>).detail;
      if (detail?.items) {
        syncRef.current = recordLocalQueueChange(syncRef.current, queueTotals(detail.items));
        setQueue(detail.items);
        setMessage(detail.message ?? null);
      }
    }
    window.addEventListener(REVIEW_QUEUE_EVENT, onQueue);
    return () => window.removeEventListener(REVIEW_QUEUE_EVENT, onQueue);
  }, []);

  // Session (starting totals + skipped set) lives in sessionStorage so a
  // refresh mid-review keeps progress; loaded after mount to avoid
  // hydration mismatch.
  useEffect(() => {
    let loaded: Session | null = null;
    try {
      const raw = window.sessionStorage.getItem(SESSION_KEY);
      if (raw) loaded = JSON.parse(raw) as Session;
    } catch {
      loaded = null;
    }
    if (!loaded || typeof loaded.startTransactions !== "number") {
      loaded = {
        startMerchants: initialTotals.merchants,
        startTransactions: initialTotals.transactions,
        startAbsCents: initialTotals.absCents,
        skipped: [],
      };
    }
    setSession(loaded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (session) {
      try {
        window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      } catch {
        // Storage unavailable; session state still works in memory.
      }
    }
  }, [session]);

  const skippedSet = useMemo(() => new Set(session?.skipped ?? []), [session]);
  const visible = useMemo(() => visibleQueueItems(queue, filter, skippedSet), [queue, filter, skippedSet]);

  // The card always reflects the active filter: fall back to the first
  // visible merchant when the selected one is filtered out.
  const current = visible.find((i) => i.key === currentKey) ?? visible[0] ?? null;
  const currentVisibleIndex = current ? visible.findIndex((i) => i.key === current.key) : -1;

  // Keep the selection inside the visible list after queue/filter changes
  // (undo restoring a merchant, refresh reconciliation, filter switches).
  useEffect(() => {
    if (currentKey && !visible.some((i) => i.key === currentKey)) {
      setCurrentKey(visible[0]?.key ?? null);
    }
  }, [visible, currentKey]);

  // Prefill the picker with the suggestion when the merchant changes.
  // (Message clearing happens in the navigation handlers, so an apply
  // confirmation survives the automatic advance to the next merchant.)
  useEffect(() => {
    if (current && prefillKeyRef.current !== current.key) {
      prefillKeyRef.current = current.key;
      setCategoryValue(current.suggestion?.categoryName ?? "");
    }
  }, [current]);

  const matchedCategory = categories.find((c) => c.name.toLowerCase() === categoryValue.trim().toLowerCase());
  const categoryValid = categoryValue.trim().length > 0 && categoryValue.trim().toLowerCase() !== "uncategorised";

  const progress = session ? reviewProgress(session.startTransactions, totals.transactions) : 0;
  const cleared = session ? Math.max(0, session.startTransactions - totals.transactions) : 0;

  function jumpTo(key: string) {
    setCurrentKey(key);
    setMessage(null);
  }

  function changeFilter(value: QueueFilter) {
    setFilter(value);
    // Card and filter must agree immediately: select the first merchant
    // of the newly filtered list (or none when it is empty).
    setCurrentKey(firstVisibleKey(queue, value, skippedSet));
    setMessage(null);
  }

  function step(delta: number) {
    if (visible.length === 0) return;
    const idx = currentVisibleIndex >= 0 ? currentVisibleIndex : 0;
    const next = visible[Math.min(visible.length - 1, Math.max(0, idx + delta))];
    if (next) jumpTo(next.key);
  }

  function skipCurrent() {
    if (!current || !session) return;
    const skipped = session.skipped.includes(current.key) ? session.skipped : [...session.skipped, current.key];
    setSession({ ...session, skipped });
    const next = nextVisibleKey(
      queue.map((i) => i.key),
      current.key,
      visibleQueueItems(queue, filter, new Set(skipped)),
      new Set(skipped),
    );
    if (next && next !== current.key) {
      jumpTo(next);
    } else {
      setMessage("All remaining merchants are skipped. Use the Skipped filter to revisit them.");
    }
  }

  function unskip(key: string) {
    if (!session) return;
    setSession({ ...session, skipped: session.skipped.filter((k) => k !== key) });
  }

  async function applyMerchant(categoryName: string) {
    if (!current) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/review/merchant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merchantKey: current.key, categoryName }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Apply failed");
      return;
    }
    // Fold the outcome into local state in the same render as the
    // confirmation, so totals/progress never lag behind the message.
    const oldKeys = queue.map((i) => i.key);
    const nextSkipped = session ? session.skipped.filter((k) => k !== current.key) : [];
    if (session && nextSkipped.length !== session.skipped.length) {
      setSession({ ...session, skipped: nextSkipped });
    }
    const nextQueue = applyMerchantOutcome(queue, current.key, {
      changedIds: Array.isArray(body.changedIds) ? body.changedIds : [],
      changedDebitCents: typeof body.changedDebitCents === "number" ? body.changedDebitCents : 0,
      changedCreditCents: typeof body.changedCreditCents === "number" ? body.changedCreditCents : 0,
      changedByAccount: Array.isArray(body.changedByAccount) ? body.changedByAccount : [],
    });
    syncRef.current = recordLocalQueueChange(syncRef.current, queueTotals(nextQueue));
    setQueue(nextQueue);
    setCurrentKey(
      nextVisibleKey(oldKeys, current.key, visibleQueueItems(nextQueue, filter, new Set(nextSkipped)), new Set(nextSkipped)),
    );
    dispatchCount(typeof body.remaining === "number" ? body.remaining : queueTotals(nextQueue).transactions);
    setMessage(
      `Categorised ${body.changed} transaction(s) as ${body.categoryName}` +
        (body.skippedOverride > 0 ? ` (${body.skippedOverride} with a single override skipped)` : "") +
        (body.skippedDirection > 0 ? ` (${body.skippedDirection} skipped — category takes the other direction)` : ""),
    );
    router.refresh();
  }

  async function applySingle(transactionId: string) {
    if (!current || !categoryValid) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/transactions/${transactionId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryName: categoryValue.trim(), scope: "single" }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Save failed");
      return;
    }
    const oldKeys = queue.map((i) => i.key);
    const nextQueue = removeTransactionFromQueue(queue, current.key, transactionId);
    syncRef.current = recordLocalQueueChange(syncRef.current, queueTotals(nextQueue));
    setQueue(nextQueue);
    if (!nextQueue.some((i) => i.key === current.key)) {
      setCurrentKey(
        nextVisibleKey(oldKeys, current.key, visibleQueueItems(nextQueue, filter, skippedSet), skippedSet),
      );
    }
    dispatchCount(queueTotals(nextQueue).transactions);
    setMessage(`Categorised 1 transaction as ${categoryValue.trim()}`);
    router.refresh();
  }

  function resetSession() {
    const fresh: Session = {
      startMerchants: totals.merchants,
      startTransactions: totals.transactions,
      startAbsCents: totals.absCents,
      skipped: [],
    };
    setSession(fresh);
    setMessage("Session progress reset.");
  }

  // Page heading + totals line live here (not in the server page) so the
  // subheading derives from the same local queue state as the progress
  // totals and updates in the same render after an apply/undo.
  const header = (
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="text-2xl font-semibold">Review uncategorised</h1>
      <span className="text-sm text-neutral-500 dark:text-neutral-400">{reviewSubheading(totals)}</span>
      <span className="ml-auto">
        <UndoButton reviewSort={sort} />
      </span>
    </div>
  );

  if (queue.length === 0) {
    return (
      <div className="space-y-4">
        {header}
        {children}
        <div className="rounded-lg border border-neutral-200 p-6 text-center dark:border-neutral-800">
          <p className="text-lg font-medium">All caught up</p>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Nothing is uncategorised right now.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}
      {children}
      {/* Progress header */}
      <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-sm">
            <strong>{totals.merchants.toLocaleString()}</strong> merchants ·{" "}
            <strong>{totals.transactions.toLocaleString()}</strong> transactions ·{" "}
            <strong>{formatMoney(totals.absCents)}</strong> remaining
          </p>
          {session && (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Session: cleared {cleared.toLocaleString()} of {session.startTransactions.toLocaleString()} transactions
              {session.skipped.length > 0 ? ` · ${session.skipped.length} skipped` : ""}
            </p>
          )}
          <span className="ml-auto flex items-center gap-2">
            <UndoButton reviewSort={sort} />
            <button
              onClick={resetSession}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700"
            >
              Reset session
            </button>
          </span>
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Review progress"
        >
          <div className="h-full bg-green-600 transition-all" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        {byAccount.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
            {byAccount.map((a) => (
              <span key={a.slug} className="rounded-full border border-neutral-300 px-2 py-0.5 dark:border-neutral-700">
                {a.name}: {a.count.toLocaleString()}
              </span>
            ))}
          </p>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        {/* Merchant card (first on mobile) */}
        <section className="order-1 min-w-0 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800 lg:order-2">
          {!current ? (
            <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">
              Nothing in this filter. Switch filters to keep reviewing.
            </p>
          ) : (
            <>
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">{current.displayName}</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {current.count.toLocaleString()} transaction(s) · {current.minDate} → {current.maxDate}
                {current.variantCount > 1 ? ` · ${current.variantCount.toLocaleString()} variants` : ""}
                {skippedSet.has(current.key) ? " · skipped this session" : ""}
              </p>
              {current.variantCount > 1 && (
                <p className="truncate text-xs text-neutral-500 dark:text-neutral-400" title={current.variantNames.join("\n")}>
                  {current.variantNames.slice(0, 3).join(" · ")}
                  {current.variantNames.length > 3 ? ` · +${current.variantNames.length - 3} more` : ""}
                </p>
              )}
            </div>
            <div className="ml-auto flex gap-1">
              <button
                onClick={() => step(-1)}
                disabled={currentVisibleIndex <= 0}
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-neutral-700"
              >
                ← Prev
              </button>
              <button
                onClick={() => step(1)}
                disabled={currentVisibleIndex < 0 || currentVisibleIndex >= visible.length - 1}
                className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-neutral-700"
              >
                Next →
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Debits</p>
              <p className="font-medium text-red-600 dark:text-red-400">{formatMoney(current.debitCents)}</p>
            </div>
            <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Credits</p>
              <p className="font-medium text-green-700 dark:text-green-400">{formatMoney(current.creditCents)}</p>
            </div>
            <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Accounts</p>
              <p className="font-medium break-words">{current.accounts.map((a) => a.name).join(", ")}</p>
            </div>
          </div>

          {current.suggestion && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-green-300 bg-green-50 p-3 text-sm dark:border-green-800 dark:bg-green-950">
              <span>
                Suggested: <strong>{current.suggestion.categoryName}</strong>{" "}
                {current.suggestion.match === "pattern" ? (
                  <>
                    (based on {current.suggestion.evidenceCount} categorised row(s) matching this merchant pattern,
                    e.g. “{current.suggestion.evidenceMerchant}”)
                  </>
                ) : (
                  <>
                    (based on {current.suggestion.evidenceCount} categorised row(s) for “
                    {current.suggestion.evidenceMerchant}”)
                  </>
                )}
              </span>
              <button
                onClick={() => applyMerchant(current.suggestion!.categoryName)}
                disabled={busy}
                className="ml-auto rounded-md bg-green-700 px-3 py-1.5 text-white disabled:opacity-40"
              >
                Accept suggestion
              </button>
            </div>
          )}

          {/* Category picker */}
          <div className="mt-4 space-y-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-neutral-500 dark:text-neutral-400">Category</span>
              <span className="flex items-center gap-2">
                <CategoryPicker
                  value={categoryValue}
                  onChange={setCategoryValue}
                  categories={categories.map((c) => ({ name: c.name, flowType: c.flowType }))}
                  placeholder="Type to search categories…"
                  ariaLabel="Category"
                  inputClassName="w-full rounded-md border border-neutral-300 px-2 py-2 dark:border-neutral-700 dark:bg-neutral-900"
                  direction={current.creditCents === 0 ? "debit" : current.debitCents === 0 ? "credit" : undefined}
                />
                {matchedCategory && (
                  <span className="whitespace-nowrap rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700">
                    {FLOW_TYPE_SHORT_LABELS[matchedCategory.flowType]}
                  </span>
                )}
              </span>
            </label>
            <div className="space-y-1.5">
              {FLOW_TYPES.map((ft) => {
                const group = categories.filter((c) => c.flowType === ft);
                if (group.length === 0) return null;
                return (
                  <p key={ft} className="flex flex-wrap items-center gap-1 text-xs">
                    <span className="w-24 shrink-0 text-neutral-500 dark:text-neutral-400">{FLOW_TYPE_LABELS[ft]}</span>
                    {group.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => setCategoryValue(c.name)}
                        className={`rounded-full border px-2 py-0.5 ${
                          matchedCategory?.id === c.id
                            ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                            : "border-neutral-300 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </p>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={() => applyMerchant(categoryValue.trim())}
                disabled={busy || !categoryValid}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
              >
                Apply to all {current.count.toLocaleString()} transaction(s)
              </button>
              {skippedSet.has(current.key) ? (
                <button
                  onClick={() => unskip(current.key)}
                  className="rounded-md border border-neutral-300 px-4 py-2 text-sm dark:border-neutral-700"
                >
                  Un-skip
                </button>
              ) : (
                <button
                  onClick={skipCurrent}
                  disabled={busy}
                  className="rounded-md border border-neutral-300 px-4 py-2 text-sm disabled:opacity-40 dark:border-neutral-700"
                >
                  Skip
                </button>
              )}
            </div>
            {current.overrideCount > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {current.overrideCount} transaction(s) carry a single override and will be skipped by “Apply to all”.
              </p>
            )}
            {message && <p className="text-sm text-green-700 dark:text-green-400">{message}</p>}
          </div>

          {/* Transaction preview with single-row apply */}
          <ul className="mt-4 space-y-2 sm:hidden">
            {current.preview.map((tx) => (
              <li key={tx.id} className="rounded-md border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">{tx.date}</span>
                  <span className={`font-semibold whitespace-nowrap ${tx.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                    {formatSigned(tx.amountCents, tx.isDebit)}
                  </span>
                </div>
                <p className="mt-1 [overflow-wrap:anywhere]">{tx.description}</p>
                {tx.hasSingleOverride && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">single override</p>
                )}
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate rounded-md bg-neutral-100 px-2 py-1 text-sm font-medium dark:bg-neutral-900">{tx.accountName}</span>
                  <button
                    onClick={() => applySingle(tx.id)}
                    disabled={busy || !categoryValid}
                    title="Apply the chosen category to this transaction only"
                    className="rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700"
                  >
                    Only this
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4 hidden overflow-x-auto overscroll-x-contain rounded-md border border-neutral-200 sm:block dark:border-neutral-800">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="bg-neutral-50 text-left text-neutral-500 dark:text-neutral-400 dark:bg-neutral-900">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2">Account</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {current.preview.map((tx) => (
                  <tr key={tx.id} className="border-t border-neutral-100 align-top dark:border-neutral-800">
                    <td className="whitespace-nowrap px-3 py-2">{tx.date}</td>
                    <td className="px-3 py-2 [overflow-wrap:anywhere]">
                      {tx.description}
                      {tx.hasSingleOverride && (
                        <span className="block text-xs text-amber-700 dark:text-amber-400">single override</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{tx.accountName}</td>
                    <td className={`whitespace-nowrap px-3 py-2 text-right ${tx.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                      {formatSigned(tx.amountCents, tx.isDebit)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <button
                        onClick={() => applySingle(tx.id)}
                        disabled={busy || !categoryValid}
                        title="Apply the chosen category to this transaction only"
                        className="rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700"
                      >
                        Only this
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {current.count > current.preview.length && (
            <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
              Showing the {current.preview.length} most recent of {current.count.toLocaleString()} transactions.
            </p>
          )}
            </>
          )}
        </section>

        {/* Jump list */}
        <aside className="order-2 min-w-0 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800 lg:order-1">
          <div className="mb-2 flex gap-1 text-xs">
            {(
              [
                ["all", "All"],
                ["pending", "Not skipped"],
                ["skipped", "Skipped"],
              ] as [QueueFilter, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                onClick={() => changeFilter(value)}
                className={`rounded-md px-2 py-1 ${
                  filter === value
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                    : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
            {visible.length.toLocaleString()} merchant(s)
            {currentVisibleIndex >= 0 ? ` · viewing ${currentVisibleIndex + 1} of ${visible.length}` : ""}
          </p>
          <div className="max-h-[32rem] space-y-1 overflow-y-auto pr-1">
            {visible.map((item) => (
              <button
                key={item.key}
                onClick={() => jumpTo(item.key)}
                className={`block w-full rounded-md px-2 py-1.5 text-left text-sm ${
                  item.key === current?.key
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                    : "hover:bg-neutral-100 dark:hover:bg-neutral-800"
                }`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{item.displayName}</span>
                  <span className="shrink-0 text-xs">{formatMoney(item.absCents)}</span>
                </span>
                <span className={`flex items-center gap-1 text-xs ${item.key === current?.key ? "" : "text-neutral-500 dark:text-neutral-400"}`}>
                  {item.count.toLocaleString()} txn · {item.maxDate}
                  {item.variantCount > 1 && <span>· {item.variantCount} variants</span>}
                  {item.suggestion && <span className="rounded-full border border-green-500 px-1 text-[10px]">suggested</span>}
                  {skippedSet.has(item.key) && <span className="rounded-full border border-amber-500 px-1 text-[10px]">skipped</span>}
                </span>
              </button>
            ))}
            {visible.length === 0 && <p className="px-2 py-4 text-sm text-neutral-500 dark:text-neutral-400">Nothing in this filter.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
