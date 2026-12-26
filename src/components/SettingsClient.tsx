"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FLOW_TYPES, FLOW_TYPE_LABELS, allowedDirectionForCategory, directionLabel, type FlowType } from "@/lib/flow-types";
import { directionConflictCount, isProtectedCategory } from "@/lib/category-delete";

interface Category { id: string; name: string; isCustom: boolean; flowType: FlowType; debitCount: number; creditCount: number; ruleCount: number }
interface Rule { id: string; merchantKey: string; isPattern: boolean; source: string; accountName: string; categoryName: string }

export default function SettingsClient({ categories, rules }: { categories: Category[]; rules: Rule[] }) {
  const router = useRouter();
  const [newCategory, setNewCategory] = useState("");
  const [newCategoryFlow, setNewCategoryFlow] = useState<FlowType>("living_expense");
  const [renames, setRenames] = useState<Record<string, string>>({});
  const [resetText, setResetText] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reassignToId, setReassignToId] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function call(url: string, init: RequestInit, success: string) {
    setBusy(true);
    setMessage(null);
    const res = await fetch(url, init);
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Request failed");
      return false;
    }
    setMessage(typeof body === "object" && body && "rulesApplied" in body
      ? `${success} Rules applied to ${body.rulesApplied} transaction(s); overrides ${body.overridesApplied} applied, ${body.overridesMissing} missing.`
      : success);
    router.refresh();
    return true;
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    if (await call("/api/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: newCategory, flowType: newCategoryFlow }) }, "Category added.")) {
      setNewCategory("");
      setNewCategoryFlow("living_expense");
    }
  }

  async function changeFlowType(id: string, flowType: FlowType) {
    await call("/api/categories", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, flowType }) }, "Flow type updated. Totals now count this category accordingly.");
  }

  async function renameCategory(id: string) {
    const name = renames[id]?.trim();
    if (!name) return;
    await call("/api/categories", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, name }) }, "Category renamed.");
  }

  async function deleteCategory(category: Category) {
    const target = categories.find((c) => c.id === reassignToId);
    if (!target) return;
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/categories", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: category.id, reassignToId: target.id }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMessage(body.error ?? "Request failed");
      return;
    }
    setDeletingId(null);
    setMessage(
      `Deleted "${body.deleted}": moved ${body.movedTransactions} transaction(s) and ${body.movedRules} rule(s) to "${target.name}".` +
        (body.directionConflicts > 0
          ? ` ${body.directionConflicts} moved row(s) break the direction rules for "${target.name}" — find them via Review or Transactions filters.`
          : ""),
    );
    router.refresh();
  }

  async function deleteRule(id: string) {
    await call("/api/rules", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }, "Rule deleted. Existing transaction categories were left as-is.");
  }

  async function importOverrides(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      setMessage("That file is not valid JSON.");
      return;
    }
    await call("/api/overrides/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }, "Overrides imported.");
    e.target.value = "";
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (
      await call(
        "/api/settings/change-password",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
        },
        "Password updated. Use the new password next time you sign in.",
      )
    ) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    }
  }

  async function resetEdits(e: React.FormEvent) {
    e.preventDefault();
    await call("/api/settings/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation: resetText }) }, "All category edits reset to original categories.");
    setResetText("");
  }

  return (
    <div className="space-y-6">
      {message && <p className="rounded-lg border border-neutral-300 p-3 text-sm dark:border-neutral-700">{message}</p>}

      <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="mb-2 font-semibold">Categories</h2>
        <form onSubmit={addCategory} className="mb-3 flex flex-wrap gap-2">
          <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="New category name" className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
          <select value={newCategoryFlow} onChange={(e) => setNewCategoryFlow(e.target.value as FlowType)} className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900">
            {FLOW_TYPES.map((ft) => (
              <option key={ft} value={ft}>{FLOW_TYPE_LABELS[ft]}</option>
            ))}
          </select>
          <button disabled={busy} className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">Add</button>
        </form>
        <ul className="space-y-1 text-sm">
          {categories.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 border-t border-neutral-100 py-1.5 dark:border-neutral-800">
              <span className="min-w-0 basis-full sm:basis-auto sm:min-w-56">{c.name}{c.isCustom ? " (custom)" : ""}</span>
              <select
                value={c.flowType}
                disabled={busy}
                onChange={(e) => changeFlowType(c.id, e.target.value as FlowType)}
                className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              >
                {FLOW_TYPES.map((ft) => (
                  <option key={ft} value={ft}>{FLOW_TYPE_LABELS[ft]}</option>
                ))}
              </select>
              <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">
                {directionLabel(allowedDirectionForCategory(c.name, c.flowType))}
              </span>
              <input
                value={renames[c.id] ?? ""}
                onChange={(e) => setRenames((prev) => ({ ...prev, [c.id]: e.target.value }))}
                placeholder="Rename to..."
                className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              />
              <button onClick={() => renameCategory(c.id)} disabled={busy} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700">Rename</button>
              {!isProtectedCategory(c.name) && deletingId !== c.id && (
                <button
                  onClick={() => {
                    setDeletingId(c.id);
                    setReassignToId(categories.find((t) => t.name === "Uncategorised")?.id ?? "");
                  }}
                  disabled={busy}
                  className="rounded-md border border-red-300 px-2 py-1 text-xs text-red-700 dark:border-red-800 dark:text-red-400"
                >
                  Delete
                </button>
              )}
              {deletingId === c.id && (
                <span className="flex basis-full flex-wrap items-center gap-2 rounded-md border border-red-300 p-2 text-xs dark:border-red-800">
                  <span>
                    Delete &ldquo;{c.name}&rdquo;? Its {(c.debitCount + c.creditCount).toLocaleString()} transaction(s) and{" "}
                    {c.ruleCount.toLocaleString()} rule(s) move to:
                  </span>
                  <select
                    value={reassignToId}
                    onChange={(e) => setReassignToId(e.target.value)}
                    className="rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
                  >
                    {categories
                      .filter((t) => t.id !== c.id)
                      .map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                  </select>
                  {(() => {
                    const target = categories.find((t) => t.id === reassignToId);
                    const conflicts = target
                      ? directionConflictCount({ targetName: target.name, targetFlowType: target.flowType, debitCount: c.debitCount, creditCount: c.creditCount })
                      : 0;
                    return conflicts > 0 ? (
                      <span className="text-amber-700 dark:text-amber-400">
                        {conflicts.toLocaleString()} row(s) would break the direction rules for that category.
                      </span>
                    ) : null;
                  })()}
                  <button onClick={() => deleteCategory(c)} disabled={busy || !reassignToId} className="rounded-md bg-red-700 px-2 py-1 text-xs text-white disabled:opacity-50">
                    Confirm delete
                  </button>
                  <button onClick={() => setDeletingId(null)} disabled={busy} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700">
                    Cancel
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
          Flow type decides how a category counts: earned income, living expenses, non-operating flows (investment/family
          transfers, loans), or internal (excluded). Change it here to move a whole category between the Overview blocks;
          use Transactions category edits for individual items. Renaming updates the name everywhere; transactions keep
          their assignment. The two system categories (card repayments, refunds) cannot be renamed, but their flow type
          can be changed. Deleting a category moves its transactions and rules to a category you choose; the system
          categories and Uncategorised cannot be deleted.
        </p>
      </section>

      <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="mb-2 font-semibold">Merchant rules ({rules.length})</h2>
        {/* Mobile: stacked cards, no sideways scrolling */}
        <ul className="max-h-96 space-y-2 overflow-y-auto overscroll-contain sm:hidden">
          {rules.map((r) => (
            <li key={r.id} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <p className="font-medium [overflow-wrap:anywhere]">
                {r.merchantKey}
                {r.isPattern && (
                  <span
                    className="ml-2 rounded-full border border-purple-400 px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-purple-600 dark:border-purple-600 dark:text-purple-300"
                    title="Pattern rule: matches every reference-number variant of this merchant"
                  >
                    Pattern
                  </span>
                )}
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                {r.accountName} · {r.categoryName} · {r.source}
              </p>
              <button onClick={() => deleteRule(r.id)} disabled={busy} className="mt-2 rounded-md border border-neutral-300 px-3 py-1.5 text-xs dark:border-neutral-700">Delete rule</button>
            </li>
          ))}
          {rules.length === 0 && (
            <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No merchant rules yet.</li>
          )}
        </ul>
        <div className="hidden max-h-96 overflow-auto overscroll-x-contain sm:block">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="text-left text-neutral-500 dark:text-neutral-400"><th className="px-2 py-1">Merchant</th><th className="px-2">Account</th><th className="px-2">Category</th><th className="px-2">Source</th><th className="px-2"></th></tr></thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100 dark:border-neutral-800">
                  <td className="px-2 py-1.5 [overflow-wrap:anywhere]">
                    {r.merchantKey}
                    {r.isPattern && (
                      <span
                        className="ml-2 rounded-full border border-purple-400 px-1.5 py-0.5 text-[10px] font-medium text-purple-600 dark:border-purple-600 dark:text-purple-300"
                        title="Pattern rule: matches every reference-number variant of this merchant"
                      >
                        Pattern
                      </span>
                    )}
                  </td>
                  <td className="px-2">{r.accountName}</td>
                  <td className="px-2">{r.categoryName}</td>
                  <td className="px-2">{r.source}</td>
                  <td className="px-2"><button onClick={() => deleteRule(r.id)} disabled={busy} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700">Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="mb-2 font-semibold">Backup &amp; restore category edits</h2>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a href="/api/export/overrides" className="rounded-md border border-neutral-300 px-3 py-1.5 dark:border-neutral-700">Export overrides JSON</a>
          <label className="flex min-w-0 flex-wrap items-center gap-2">
            <span>Import overrides JSON</span>
            <input type="file" accept="application/json,.json" onChange={importOverrides} className="max-w-full" />
          </label>
        </div>
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">The export contains custom categories, your manual merchant rules and single-transaction overrides (matched by source hash).</p>
      </section>

      <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="mb-2 font-semibold">Change password</h2>
        <form onSubmit={changePassword} className="max-w-sm space-y-3">
          <label className="block">
            <span className="text-sm">Current password</span>
            <input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
          </label>
          <label className="block">
            <span className="text-sm">New password</span>
            <input type="password" required autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
          </label>
          <label className="block">
            <span className="text-sm">Confirm new password</span>
            <input type="password" required autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
          </label>
          <button disabled={busy} className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">Update password</button>
        </form>
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">At least 12 characters. The new password is stored (hashed) in the database and takes precedence over the ADMIN_PASSWORD_HASH environment variable. Your current session stays signed in.</p>
      </section>

      <section className="rounded-lg border border-red-300 p-4 dark:border-red-900">
        <h2 className="mb-2 font-semibold text-red-700 dark:text-red-300">Reset all category edits</h2>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Restores every transaction to its original category, clears single overrides and manual/imported merchant rules, and clears edit history. Transactions themselves are not deleted.</p>
        <form onSubmit={resetEdits} className="mt-3 flex flex-wrap gap-2">
          <input value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder='Type RESET to confirm' className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900" />
          <button disabled={busy || resetText !== "RESET"} className="rounded-md bg-red-600 px-3 py-1.5 text-sm text-white disabled:opacity-50">Reset edits</button>
        </form>
      </section>
    </div>
  );
}
