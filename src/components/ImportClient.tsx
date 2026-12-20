"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { AccountOption } from "@/lib/account-options";
import CategoryPicker from "@/components/CategoryPicker";
import { formatSigned } from "@/lib/format";

interface PreviewRow {
  date: string;
  description: string;
  merchant: string;
  amountCents: number;
  isDebit: boolean;
  balanceCents: number | null;
  categoryName: string;
  raw?: Record<string, string>;
  sourceHash: string;
  status: "new" | "duplicate";
  suggestedSource: string;
}

const SUGGESTED_SOURCE_LABELS: Record<string, string> = {
  rule: "merchant rule",
  "rule-pattern": "pattern rule",
  "rule-contains": "merchant rule (description match)",
  csv: "file category",
  keyword: "keyword",
  uncategorised: "no match",
};

interface Preview {
  format: string;
  detectedAccount: string;
  accountSlug: string;
  filename: string;
  fileSha256: string;
  rows: PreviewRow[];
  warnings: string[];
  summary: { parsed: number; newRows: number; duplicates: number };
}

export default function ImportClient({
  categories,
  accounts,
}: {
  categories: string[];
  accounts: AccountOption[];
}) {
  const router = useRouter();
  const [account, setAccount] = useState<string>("auto");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  async function upload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (account !== "auto") form.set("account", account);
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await fetch("/api/import/preview", { method: "POST", body: form });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "Preview failed");
      return;
    }
    setPreview(body);
    setRows(body.rows);
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/import/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountSlug: preview.accountSlug,
        filename: preview.filename,
        fileSha256: preview.fileSha256,
        format: preview.format,
        warnings: preview.warnings,
        rows: rows.map((r) => ({
          date: r.date,
          description: r.description,
          merchant: r.merchant,
          amountCents: r.amountCents,
          isDebit: r.isDebit,
          balanceCents: r.balanceCents,
          categoryName: r.categoryName,
          raw: r.raw,
        })),
      }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(body.error ?? "Import failed");
      return;
    }
    setResult(`Imported ${body.inserted} new transaction(s); skipped ${body.skippedDuplicate} duplicate(s). Batch ${body.batchId}.`);
    setPreview(null);
    setRows([]);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={upload} className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-xs text-neutral-500 dark:text-neutral-400">Statement file (CSV or PDF)</span>
          <input type="file" name="file" accept=".csv,.pdf,text/csv,application/pdf" required className="max-w-full text-sm" />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-xs text-neutral-500 dark:text-neutral-400">Account</span>
          <select value={account} onChange={(e) => setAccount(e.target.value)} className="w-full max-w-full rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
            <option value="auto">Auto-detect</option>
            {accounts.map((a) => (
              <option key={a.slug} value={a.slug}>{a.name}</option>
            ))}
          </select>
        </label>
        <button disabled={busy} className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
          {busy ? "Parsing..." : "Preview import"}
        </button>
      </form>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {result && <p className="rounded-lg border border-green-300 bg-green-50 p-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100">{result}</p>}

      {preview && (
        <div className="space-y-3">
          <div className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
            <p>
              <strong>{preview.filename}</strong> · format {preview.format} · account {preview.accountSlug} ·{" "}
              {preview.summary.parsed} parsed · {preview.summary.newRows} new · {preview.summary.duplicates} duplicate
            </p>
            {preview.warnings.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-700 dark:text-amber-300">
                {preview.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-neutral-500 dark:text-neutral-400">
              Review the suggested categories below (duplicates are shown for reference and will not be re-imported),
              then confirm. Existing transactions and your manual edits are never overwritten.
            </p>
            <button onClick={confirm} disabled={busy || preview.summary.newRows === 0} className="mt-3 rounded-md bg-neutral-900 px-3 py-1.5 text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
              {busy ? "Importing..." : `Confirm import (${preview.summary.newRows} new)`}
            </button>
          </div>
          {/* Mobile: stacked cards, no sideways scrolling */}
          <ul className="max-h-[32rem] space-y-2 overflow-y-auto overscroll-contain sm:hidden">
            {rows.map((r, i) => (
              <li key={r.sourceHash + i} className={`rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800 ${r.status === "duplicate" ? "opacity-50" : ""}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">
                    {r.date} · {r.status === "new" ? "New" : "Duplicate"}
                  </span>
                  <span className={`font-semibold whitespace-nowrap ${r.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                    {formatSigned(r.amountCents, r.isDebit)}
                  </span>
                </div>
                <p className="mt-1 [overflow-wrap:anywhere]">{r.description}</p>
                {r.merchant !== r.description && (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 [overflow-wrap:anywhere]">{r.merchant}</p>
                )}
                <div className="mt-2">
                  <CategoryPicker
                    value={r.categoryName}
                    disabled={r.status === "duplicate"}
                    onChange={(name) => setRows((prev) => prev.map((row, j) => (j === i ? { ...row, categoryName: name } : row)))}
                    categories={categories.map((c) => ({ name: c }))}
                    ariaLabel="Category"
                    inputClassName="w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                    direction={r.isDebit ? "debit" : "credit"}
                  />
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    via {SUGGESTED_SOURCE_LABELS[r.suggestedSource] ?? r.suggestedSource}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden max-h-[32rem] overflow-auto rounded-lg border border-neutral-200 sm:block dark:border-neutral-800">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-neutral-50 text-left text-neutral-500 dark:text-neutral-400 dark:bg-neutral-900">
                  <th className="px-3 py-2">Status</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Category</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.sourceHash + i} className={`border-t border-neutral-100 dark:border-neutral-800 ${r.status === "duplicate" ? "opacity-50" : ""}`}>
                    <td className="px-3 py-2">{r.status === "new" ? "New" : "Duplicate"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.date}</td>
                    <td className="px-3 py-2 [overflow-wrap:anywhere]">{r.description}<span className="block text-xs text-neutral-500 dark:text-neutral-400">{r.merchant}</span></td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">{formatSigned(r.amountCents, r.isDebit)}</td>
                    <td className="px-3 py-2">
                      <CategoryPicker
                        value={r.categoryName}
                        disabled={r.status === "duplicate"}
                        onChange={(name) => setRows((prev) => prev.map((row, j) => (j === i ? { ...row, categoryName: name } : row)))}
                        categories={categories.map((c) => ({ name: c }))}
                        ariaLabel="Category"
                        inputClassName="w-full min-w-44 rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                        direction={r.isDebit ? "debit" : "credit"}
                      />
                      <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        via {SUGGESTED_SOURCE_LABELS[r.suggestedSource] ?? r.suggestedSource}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
