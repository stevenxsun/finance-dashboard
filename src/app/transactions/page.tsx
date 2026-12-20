import Link from "next/link";
import DbError from "@/components/DbError";
import AutoSubmitForm from "@/components/AutoSubmitForm";
import CategoryEditor from "@/components/CategoryEditor";
import UndoButton from "@/components/UndoButton";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import {
  FLOW_TYPES,
  FLOW_TYPE_BADGE_CLASSES,
  FLOW_TYPE_LABELS,
  FLOW_TYPE_SHORT_LABELS,
  parseFlowTypeParam,
} from "@/lib/flow-types";
import { formatMoney, formatSigned } from "@/lib/format";
import { listCategories, listTransactions } from "@/lib/queries";
import { merchantPatternKey } from "@/lib/merchant-pattern";
import { parseSortDirection } from "@/lib/statement-order";

export const dynamic = "force-dynamic";

function getParam(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = params[key];
  return Array.isArray(v) ? v[0] : v;
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseFilters(params);
  const page = Math.max(1, Number(getParam(params, "page") ?? "1") || 1);
  const search = getParam(params, "q");
  const categoryId = getParam(params, "category");
  const merchant = getParam(params, "merchant");
  const typeParam = getParam(params, "type");
  const flowType = parseFlowTypeParam(getParam(params, "flow"));
  const editedOnly = getParam(params, "edited") === "1";
  const sortDirection = parseSortDirection(getParam(params, "sort"));
  try {
    const [categories, { rows, total, pageSize }] = await Promise.all([
      listCategories(),
      listTransactions({
        ...filters,
        flowType,
        search,
        categoryId,
        merchant,
        type: typeParam === "debit" || typeParam === "credit" ? typeParam : undefined,
        editedOnly,
        page,
        sortDirection,
      }),
    ]);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const baseParams = new URLSearchParams();
    if (filters.from) baseParams.set("from", filters.from);
    if (filters.to) baseParams.set("to", filters.to);
    if (filters.account !== "all") baseParams.set("account", filters.account);
    if (filters.operating) baseParams.set("operating", "1");
    if (search) baseParams.set("q", search);
    if (categoryId) baseParams.set("category", categoryId);
    if (merchant) baseParams.set("merchant", merchant);
    if (typeParam) baseParams.set("type", typeParam);
    if (flowType) baseParams.set("flow", flowType);
    if (editedOnly) baseParams.set("edited", "1");
    if (sortDirection === "asc") baseParams.set("sort", "asc");
    const sortHref = (dir: "asc" | "desc") => {
      const s = new URLSearchParams(baseParams);
      if (dir === "asc") s.set("sort", "asc");
      else s.delete("sort");
      s.delete("page");
      const qs = s.toString();
      return qs ? `/transactions?${qs}` : "/transactions";
    };
    const sortPill = (active: boolean) =>
      `rounded-full border px-2.5 py-1 text-xs ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`;
    const pageHref = (p: number) => {
      const s = new URLSearchParams(baseParams);
      s.set("page", String(p));
      return `/transactions?${s.toString()}`;
    };
    const exportHref = `/api/export/transactions?${baseParams.toString()}`;
    const categoryNames = categories.map((c) => ({ name: c.name, flowType: c.flowType }));

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">Transactions</h1>
          <span className="text-sm text-neutral-500 dark:text-neutral-400">{total.toLocaleString()} matching</span>
          <span className="ml-auto flex gap-2">
            <UndoButton />
            <a href={exportHref} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">Export CSV</a>
          </span>
        </div>

        {/* Filter controls are keyed by their URL values so they remount and
            reflect the URL after Reset / back-forward navigation instead of
            keeping stale uncontrolled DOM state. */}
        <AutoSubmitForm action="/transactions" className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
          {filters.from && <input type="hidden" name="from" value={filters.from} />}
          {filters.to && <input type="hidden" name="to" value={filters.to} />}
          <input type="hidden" name="account" value={filters.account} />
          {filters.operating && <input type="hidden" name="operating" value="1" />}
          {merchant && <input type="hidden" name="merchant" value={merchant} />}
          {sortDirection === "asc" && <input type="hidden" name="sort" value="asc" />}
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">Search</span>
            <input name="q" defaultValue={search ?? ""} key={`q-${search ?? ""}`} placeholder="Description or merchant" className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">Category</span>
            <select name="category" defaultValue={categoryId ?? ""} key={`category-${categoryId ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">Flow</span>
            <select name="flow" defaultValue={flowType ?? ""} key={`flow-${flowType ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
              <option value="">All flows</option>
              {FLOW_TYPES.map((ft) => (
                <option key={ft} value={ft}>{FLOW_TYPE_LABELS[ft]}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">Type</span>
            <select name="type" defaultValue={typeParam ?? ""} key={`type-${typeParam ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
              <option value="">Debit + credit</option>
              <option value="debit">Debit</option>
              <option value="credit">Credit</option>
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2">
            <input type="checkbox" name="edited" value="1" defaultChecked={editedOnly} key={`edited-${editedOnly ? "1" : "0"}`} />
            <span className="text-xs">Edited only</span>
          </label>
          {merchant && <span className="pb-2 text-xs">Merchant: <strong>{merchant}</strong></span>}
          <button type="submit" className="rounded-md bg-neutral-900 px-3 py-1.5 text-white dark:bg-white dark:text-neutral-900">Apply filters</button>
          <span className="ml-auto flex items-center gap-1.5 pb-1">
            <span className="text-xs text-neutral-500 dark:text-neutral-400">Order:</span>
            <Link className={sortPill(sortDirection === "desc")} href={sortHref("desc")}>Newest first</Link>
            <Link className={sortPill(sortDirection === "asc")} href={sortHref("asc")}>Oldest first</Link>
          </span>
        </AutoSubmitForm>

        {/* Mobile: stacked cards, no sideways scrolling */}
        <ul className="space-y-2 sm:hidden">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">{r.date}</span>
                <span className={`font-semibold whitespace-nowrap ${r.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                  {formatSigned(r.amountCents, r.isDebit)}
                </span>
              </div>
              <p className="mt-1 [overflow-wrap:anywhere]">{r.description}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {merchantPatternKey(r.merchant) !== merchantPatternKey(r.description) ? r.merchant : ""}
                {r.hasSingleOverride ? " · single override" : ""}{" "}
                <span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${FLOW_TYPE_BADGE_CLASSES[r.flowType]}`}>
                  {FLOW_TYPE_SHORT_LABELS[r.flowType]}
                </span>
              </p>
              <div className="mt-2 flex items-center justify-between gap-3 rounded-md bg-neutral-100 px-2.5 py-1.5 dark:bg-neutral-900">
                <span className="min-w-0 truncate text-sm font-medium">{r.accountName}</span>
                <span className="text-sm whitespace-nowrap">
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">Balance </span>
                  <span className={`font-semibold ${r.balanceSource === "computed" ? "italic" : ""}`}>
                    {r.balanceAfterCents === null ? "-" : formatMoney(r.balanceAfterCents)}
                  </span>
                </span>
              </div>
              <div className="mt-2">
                <CategoryEditor
                  transactionId={r.id}
                  currentCategory={r.categoryName}
                  originalCategory={r.originalCategoryName}
                  categories={categoryNames}
                  merchant={r.merchant}
                  isDebit={r.isDebit}
                />
              </div>
            </li>
          ))}
          {rows.length === 0 && (
            <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No transactions match these filters.</li>
          )}
        </ul>

        <div className="hidden overflow-x-auto rounded-lg border border-neutral-200 sm:block dark:border-neutral-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-neutral-50 text-left text-neutral-500 dark:text-neutral-400 dark:bg-neutral-900">
                <th className="px-3 py-2">Date</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Account</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2 text-right" title="Balance after this transaction (per account timeline)">Balance</th>
                <th className="px-3 py-2">Category (edit)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100 align-top dark:border-neutral-800">
                  <td className="whitespace-nowrap px-3 py-2">{r.date}</td>
                  <td className="px-3 py-2 [overflow-wrap:anywhere]">
                    {r.description}
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                      {r.merchant}{r.hasSingleOverride ? " · single override" : ""}{" "}
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${FLOW_TYPE_BADGE_CLASSES[r.flowType]}`}>
                        {FLOW_TYPE_SHORT_LABELS[r.flowType]}
                      </span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{r.accountName}</td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right ${r.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                    {formatSigned(r.amountCents, r.isDebit)}
                  </td>
                  <td
                    className={`whitespace-nowrap px-3 py-2 text-right text-neutral-500 dark:text-neutral-400 ${r.balanceSource === "computed" ? "italic" : ""}`}
                    title={r.balanceSource === "computed" ? "Computed from transaction history" : undefined}
                  >
                    {r.balanceAfterCents === null ? "-" : formatMoney(r.balanceAfterCents)}
                  </td>
                  <td className="px-3 py-2">
                    <CategoryEditor
                      transactionId={r.id}
                      currentCategory={r.categoryName}
                      originalCategory={r.originalCategoryName}
                      categories={categoryNames}
                      merchant={r.merchant}
                      isDebit={r.isDebit}
                    />
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-neutral-500 dark:text-neutral-400">No transactions match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Transactions are listed in true statement order (same-day rows follow the statement, so
          balances chain {sortDirection === "asc" ? "top-to-bottom" : "bottom-to-top"}). Balance is
          the account balance after each transaction, on that account&apos;s full timeline. Statement
          balances are shown where the statement provided one; other values are computed from
          transaction history and reconcile to the statement balances around them.
        </p>
        <div className="flex items-center gap-3 text-sm">
          {page > 1 && <Link className="underline" href={pageHref(page - 1)}>← Previous</Link>}
          <span>Page {page} of {totalPages}</span>
          {page < totalPages && <Link className="underline" href={pageHref(page + 1)}>Next →</Link>}
        </div>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
