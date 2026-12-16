"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { REVIEW_COUNT_EVENT, REVIEW_QUEUE_EVENT, type QueueSort } from "@/lib/review-queue";

export default function UndoButton({ reviewSort }: { reviewSort?: QueueSort }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function undo() {
    setBusy(true);
    const url = reviewSort ? `/api/edits/undo?review=1&sort=${reviewSort}` : "/api/edits/undo";
    const res = await fetch(url, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Undo failed");
      return;
    }
    // On the review page, hand the refreshed queue to the client before
    // showing the confirmation so totals and message land together.
    if (body.queue) {
      window.dispatchEvent(
        new CustomEvent(REVIEW_QUEUE_EVENT, {
          detail: { items: body.queue.items, remaining: body.remaining },
        }),
      );
      if (typeof body.remaining === "number") {
        window.dispatchEvent(new CustomEvent<number>(REVIEW_COUNT_EVENT, { detail: body.remaining }));
      }
    }
    setMessage(body.changed > 0 ? `Undid last edit (${body.changed} transaction(s))` : "Nothing to undo");
    router.refresh();
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button onClick={undo} disabled={busy} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
        Undo last edit
      </button>
      {message && <span className="text-xs text-neutral-500">{message}</span>}
    </span>
  );
}
