"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CategoryPicker from "@/components/CategoryPicker";
import { displayedEditorValue, editorMessageVisible } from "@/lib/category-editor";
import type { PickerCategory } from "@/lib/category-picker";

interface Props {
  transactionId: string;
  currentCategory: string;
  originalCategory: string;
  categories: PickerCategory[];
  merchant: string;
  isDebit: boolean;
}

export default function CategoryEditor({ transactionId, currentCategory, originalCategory, categories, merchant, isDebit }: Props) {
  const router = useRouter();
  // Unsaved typing only; null means "show the server category", so an
  // Undo/Revert refresh is reflected immediately.
  const [draft, setDraft] = useState<string | null>(null);
  const [scope, setScope] = useState<"single" | "merchant">("single");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; forCategory: string } | null>(null);
  const value = displayedEditorValue(draft, currentCategory);
  const edited = currentCategory !== originalCategory;

  async function apply() {
    const name = value.trim();
    if (!name || name === currentCategory) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch(`/api/transactions/${transactionId}/category`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryName: name, scope }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage({ text: body.error ?? "Save failed", forCategory: currentCategory });
      return;
    }
    setDraft(null);
    setMessage({
      text: scope === "merchant" ? `Saved for ${body.changed} transaction(s)` : "Saved",
      forCategory: name,
    });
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
      setDraft(null);
      setMessage({ text: "Reverted", forCategory: originalCategory });
      router.refresh();
    }
  }

  return (
    <div className="min-w-56 space-y-1">
      <div className="flex gap-1">
        <CategoryPicker value={value} onChange={setDraft} categories={categories} ariaLabel="Category" direction={isDebit ? "debit" : "credit"} />
        <button onClick={apply} disabled={busy || value.trim() === currentCategory} className="rounded-md bg-neutral-900 px-2 py-1 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900">
          Save
        </button>
        {edited && (
          <button onClick={revert} disabled={busy} title={`Revert to ${originalCategory}`} className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700">
            Revert
          </button>
        )}
      </div>
      <label className="flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
        <input type="checkbox" checked={scope === "merchant"} onChange={(e) => setScope(e.target.checked ? "merchant" : "single")} />
        Apply to all “{merchant}” and its reference-number variants on this account
      </label>
      {edited && <p className="text-xs text-amber-700 dark:text-amber-400">Edited · original: {originalCategory}</p>}
      {message && editorMessageVisible(message.forCategory, currentCategory) && (
        <p className="text-xs text-green-700 dark:text-green-400">{message.text}</p>
      )}
    </div>
  );
}
