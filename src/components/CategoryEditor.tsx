"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { syncEditorValue } from "@/lib/category-editor";

interface Props {
  transactionId: string;
  currentCategory: string;
  originalCategory: string;
  categories: string[];
  merchant: string;
}

export default function CategoryEditor({ transactionId, currentCategory, originalCategory, categories, merchant }: Props) {
  const router = useRouter();
  const [value, setValue] = useState(currentCategory);
  // router.refresh() after an undo/revert/merchant edit re-renders this row
  // with a new currentCategory, but useState keeps the old input text.
  // Follow the server value unless the user has unsaved typing.
  const [prevCategory, setPrevCategory] = useState(currentCategory);
  if (currentCategory !== prevCategory) {
    setValue(syncEditorValue(value, prevCategory, currentCategory));
    setPrevCategory(currentCategory);
  }
  const [scope, setScope] = useState<"single" | "merchant">("single");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const edited = currentCategory !== originalCategory;
  const listId = `cats-${transactionId}`;

  async function apply() {
    if (!value.trim() || value.trim() === currentCategory) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/transactions/${transactionId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryName: value.trim(), scope }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Save failed");
      return;
    }
    setMessage(scope === "merchant" ? `Saved for ${body.changed} transaction(s)` : "Saved");
    router.refresh();
  }

  async function revert() {
    setBusy(true);
    const res = await fetch(`/api/transactions/${transactionId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revert: true }),
    });
    setBusy(false);
    if (res.ok) {
      setValue(originalCategory);
      setMessage("Reverted");
      router.refresh();
    }
  }

  return (
    <div className="min-w-56 space-y-1">
      <div className="flex gap-1">
        <input
          list={listId}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          aria-label="Category"
        />
        <datalist id={listId}>
          {categories.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <button onClick={apply} disabled={busy || value.trim() === currentCategory} className="rounded-md bg-neutral-900 px-2 py-1 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900">
          Save
        </button>
        {edited && (
          <button onClick={revert} disabled={busy} title={`Revert to ${originalCategory}`} className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700">
            Revert
          </button>
        )}
      </div>
      <label className="flex items-center gap-1 text-xs text-neutral-500">
        <input type="checkbox" checked={scope === "merchant"} onChange={(e) => setScope(e.target.checked ? "merchant" : "single")} />
        Apply to all “{merchant}” on this account
      </label>
      {edited && <p className="text-xs text-amber-600">Edited · original: {originalCategory}</p>}
      {message && <p className="text-xs text-green-600">{message}</p>}
    </div>
  );
}
