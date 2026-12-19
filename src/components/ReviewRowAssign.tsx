"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CategoryPicker from "@/components/CategoryPicker";
import { REVIEW_COUNT_EVENT } from "@/lib/review-queue";
import { FLOW_TYPE_SHORT_LABELS, type FlowType } from "@/lib/flow-types";

interface Props {
  transactionId: string;
  categories: { id: string; name: string; flowType: FlowType }[];
  suggestionName?: string | null;
  isDebit: boolean;
}

/** Inline single-transaction category assignment for the review list view. */
export default function ReviewRowAssign({ transactionId, categories, suggestionName, isDebit }: Props) {
  const router = useRouter();
  const [value, setValue] = useState(suggestionName ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const matched = categories.find((c) => c.name.toLowerCase() === value.trim().toLowerCase());
  const valid = value.trim().length > 0 && value.trim().toLowerCase() !== "uncategorised";

  async function apply() {
    if (!valid) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/transactions/${transactionId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryName: value.trim(), scope: "single" }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Save failed");
      return;
    }
    try {
      const countRes = await fetch("/api/review/count");
      const countBody = await countRes.json().catch(() => ({}));
      if (countRes.ok && typeof countBody.count === "number") {
        window.dispatchEvent(new CustomEvent<number>(REVIEW_COUNT_EVENT, { detail: countBody.count }));
      }
    } catch {
      // Badge refresh is best-effort.
    }
    router.refresh();
  }

  return (
    <div className="min-w-56 space-y-1">
      <div className="flex items-center gap-1">
        <CategoryPicker
          value={value}
          onChange={setValue}
          categories={categories.map((c) => ({ name: c.name, flowType: c.flowType }))}
          placeholder="Category…"
          ariaLabel="Category"
          direction={isDebit ? "debit" : "credit"}
        />
        <button
          onClick={apply}
          disabled={busy || !valid}
          className="rounded-md bg-neutral-900 px-2 py-1 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
        >
          Apply
        </button>
      </div>
      {matched && <p className="text-xs text-neutral-500 dark:text-neutral-400">{FLOW_TYPE_SHORT_LABELS[matched.flowType]}</p>}
      {suggestionName && !matched && <p className="text-xs text-green-700 dark:text-green-400">Suggested: {suggestionName}</p>}
      {message && <p className="text-xs text-red-600 dark:text-red-400">{message}</p>}
    </div>
  );
}
