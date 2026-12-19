"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { REVIEW_COUNT_EVENT, REVIEW_QUEUE_EVENT, type QueueSort } from "@/lib/review-queue";

/**
 * Window event syncing the busy state across every UndoButton instance
 * (the review page renders two). Detail: boolean.
 */
const UNDO_BUSY_EVENT = "fd:undo-busy";

/**
 * Shared in-flight flag: two buttons clicked in quick succession must
 * not fire two undo POSTs (the second would undo the next edit group,
 * or race the first). Only the initiating click runs; the busy event
 * disables every instance meanwhile.
 */
let undoInFlight = false;

function setUndoBusy(busy: boolean) {
  undoInFlight = busy;
  window.dispatchEvent(new CustomEvent<boolean>(UNDO_BUSY_EVENT, { detail: busy }));
}

export default function UndoButton({ reviewSort }: { reviewSort?: QueueSort }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function onBusy(event: Event) {
      const isBusy = (event as CustomEvent<boolean>).detail === true;
      setBusy(isBusy);
      // A new undo supersedes any confirmation another instance is
      // still showing; only the initiating button sets a fresh one.
      if (isBusy) setMessage(null);
    }
    window.addEventListener(UNDO_BUSY_EVENT, onBusy);
    return () => window.removeEventListener(UNDO_BUSY_EVENT, onBusy);
  }, []);

  async function undo() {
    if (undoInFlight) return;
    setUndoBusy(true);
    try {
      const url = reviewSort ? `/api/edits/undo?review=1&sort=${reviewSort}` : "/api/edits/undo";
      const res = await fetch(url, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(body.error ?? "Undo failed");
        return;
      }
      const confirmation =
        body.changed > 0 ? `Undid last edit (${body.changed} transaction(s))` : "Nothing to undo";
      // On the review page, hand the refreshed queue to the client
      // before showing the confirmation so totals and message land
      // together; the confirmation also replaces the merchant card's
      // apply message. One refresh per undo — the event already
      // carries the queue, and the shared in-flight flag above stops
      // the page's second UndoButton from refreshing again.
      if (body.queue) {
        window.dispatchEvent(
          new CustomEvent(REVIEW_QUEUE_EVENT, {
            detail: { items: body.queue.items, remaining: body.remaining, message: confirmation },
          }),
        );
        if (typeof body.remaining === "number") {
          window.dispatchEvent(new CustomEvent<number>(REVIEW_COUNT_EVENT, { detail: body.remaining }));
        }
      }
      setMessage(confirmation);
      router.refresh();
    } catch {
      setMessage("Undo failed");
    } finally {
      setUndoBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={undo} disabled={busy} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
        Undo last edit
      </button>
      {message && <span className="text-xs text-neutral-500 dark:text-neutral-400">{message}</span>}
    </span>
  );
}
