import Link from "next/link";
import DbError from "@/components/DbError";
import ReviewClient from "@/components/ReviewClient";
import ReviewRowAssign from "@/components/ReviewRowAssign";
import UndoButton from "@/components/UndoButton";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { formatMoney, formatSigned } from "@/lib/format";
import { merchantPatternKey } from "@/lib/merchant-pattern";
import { parseQueueSort, type QueueSort } from "@/lib/review-queue";
import { getReviewCategories, getReviewData, getUncategorisedTransactionsPage } from "@/lib/review-queries";

export const dynamic = "force-dynamic";

function getParam(params: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = params[key];
  return Array.isArray(v) ? v[0] : v;
}

const SORT_LABELS: Record<QueueSort, string> = {
  amount: "By $ impact",
  count: "By count",
  recent: "Most recent",
};

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const sort = parseQueueSort(getParam(params, "sort"));
  const mode = getParam(params, "mode") === "transactions" ? "transactions" : "merchants";
  const page = Math.max(1, Number(getParam(params, "page") ?? "1") || 1);

  try {
    const [data, categories, txPage] = await Promise.all([
      getReviewData(sort),
      getReviewCategories(),
      mode === "transactions" ? getUncategorisedTransactionsPage(page) : Promise.resolve(null),
    ]);
    const { items, totals, byAccount, totalTransactions } = data;
    const categorisedCount = totalTransactions - totals.transactions;

    const modeHref = (m: "merchants" | "transactions") =>
      m === "merchants" ? `/review?sort=${sort}` : `/review?mode=transactions&sort=${sort}`;
    const sortHref = (s: QueueSort) => `/review?sort=${s}`;
    const pageHref = (p: number) => `/review?mode=transactions&sort=${sort}&page=${p}`;
    const totalPages = txPage ? Math.max(1, Math.ceil(txPage.total / txPage.pageSize)) : 1;

    // Suggestions for the flat list come from the merchant queue items,
    // keyed by pattern key like the queue itself.
    const suggestionByKey = new Map(items.map((i) => [i.key, i.suggestion?.categoryName ?? null]));
    const suggestionForMerchant = (merchant: string) => suggestionByKey.get(merchantPatternKey(merchant)) ?? null;

    // In merchant mode the heading + totals line are rendered by
    // ReviewClient from its local queue state, so they update in the same
    // render as the progress totals after an apply/undo; the server only
    // renders the heading for the transactions list and the empty state.
    const showServerHeader = !(mode === "merchants" && totals.transactions > 0);

    const modeNav = (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <nav aria-label="Review mode" className="flex gap-1">
            {(
              [
                ["merchants", "Merchant queue"],
                ["transactions", "Transactions"],
              ] as const
            ).map(([value, label]) => (
              <Link
                key={value}
                href={modeHref(value)}
                aria-current={mode === value ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 ${
                  mode === value
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                    : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>
          {mode === "merchants" && (
            <nav aria-label="Queue sort" className="ml-auto flex gap-1">
              {(Object.keys(SORT_LABELS) as QueueSort[]).map((s) => (
                <Link
                  key={s}
                  href={sortHref(s)}
                  aria-current={sort === s ? "page" : undefined}
                  className={`rounded-md px-3 py-1.5 ${
                    sort === s
                      ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                      : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                  }`}
                >
                  {SORT_LABELS[s]}
                </Link>
              ))}
            </nav>
          )}
        </div>
    );

    return (
      <div className="space-y-4">
        {showServerHeader && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold">Review uncategorised</h1>
              <span className="text-sm text-neutral-500 dark:text-neutral-400">
                {totals.transactions.toLocaleString()} transaction(s) · {totals.merchants.toLocaleString()} merchant(s) ·{" "}
                {formatMoney(totals.absCents)}
              </span>
              <span className="ml-auto">
                <UndoButton reviewSort={sort} />
              </span>
            </div>
            {modeNav}
          </>
        )}

        {totals.transactions === 0 ? (
          <section className="rounded-lg border border-green-300 bg-green-50 p-8 text-center dark:border-green-800 dark:bg-green-950">
            <p className="text-xl font-semibold">All caught up 🎉</p>
            <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
              Every transaction is categorised — {categorisedCount.toLocaleString()} of{" "}
              {totalTransactions.toLocaleString()} transactions have a category. New imports that don’t match a
              merchant rule will appear here.
            </p>
            <p className="mt-4">
              <Link href="/transactions" className="underline">
                Browse transactions
              </Link>
            </p>
          </section>
        ) : mode === "merchants" ? (
          <ReviewClient items={items} categories={categories} totals={totals} byAccount={byAccount} sort={sort}>
            {modeNav}
          </ReviewClient>
        ) : (
          txPage && (
            <div className="space-y-3">
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                {txPage.total.toLocaleString()} uncategorised transaction(s), newest first. Assign a category per row
                (single-transaction scope); use the merchant queue to clear a merchant in one go.
              </p>
              <ul className="space-y-2 sm:hidden">
                {txPage.rows.map((r) => (
                  <li key={r.id} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">{r.date}</span>
                      <span className={`font-semibold whitespace-nowrap ${r.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}>
                        {formatSigned(r.amountCents, r.isDebit)}
                      </span>
                    </div>
                    <p className="mt-1 [overflow-wrap:anywhere]">{r.description}</p>
                    {(r.merchant.trim().toLowerCase() !== r.description.trim().toLowerCase() || r.hasSingleOverride) && (
                      <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        {r.merchant.trim().toLowerCase() !== r.description.trim().toLowerCase() ? r.merchant : ""}
                        {r.hasSingleOverride ? " · single override" : ""}
                      </p>
                    )}
                    <p className="mt-1.5">
                      <span className="rounded-md bg-neutral-100 px-2 py-1 text-sm font-medium dark:bg-neutral-900">{r.accountName}</span>
                    </p>
                    <div className="mt-2">
                      <ReviewRowAssign
                        transactionId={r.id}
                        categories={categories}
                        suggestionName={suggestionForMerchant(r.merchant)}
                        isDebit={r.isDebit}
                      />
                    </div>
                  </li>
                ))}
                {txPage.rows.length === 0 && (
                  <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No uncategorised transactions on this page.</li>
                )}
              </ul>
              <div className="hidden overflow-x-auto rounded-lg border border-neutral-200 sm:block dark:border-neutral-800">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-neutral-50 text-left text-neutral-500 dark:text-neutral-400 dark:bg-neutral-900">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2">Account</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Category</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txPage.rows.map((r) => (
                      <tr key={r.id} className="border-t border-neutral-100 align-top dark:border-neutral-800">
                        <td className="whitespace-nowrap px-3 py-2">{r.date}</td>
                        <td className="px-3 py-2 [overflow-wrap:anywhere]">
                          {r.description}
                          <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                            {r.merchant}
                            {r.hasSingleOverride ? " · single override" : ""}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">{r.accountName}</td>
                        <td
                          className={`whitespace-nowrap px-3 py-2 text-right ${r.isDebit ? "text-red-600 dark:text-red-400" : "text-green-700 dark:text-green-400"}`}
                        >
                          {formatSigned(r.amountCents, r.isDebit)}
                        </td>
                        <td className="px-3 py-2">
                          <ReviewRowAssign
                            transactionId={r.id}
                            categories={categories}
                            suggestionName={suggestionForMerchant(r.merchant)}
                            isDebit={r.isDebit}
                          />
                        </td>
                      </tr>
                    ))}
                    {txPage.rows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-neutral-500 dark:text-neutral-400">
                          No uncategorised transactions on this page.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center gap-3 text-sm">
                {page > 1 && (
                  <Link className="underline" href={pageHref(page - 1)}>
                    ← Previous
                  </Link>
                )}
                <span>
                  Page {page} of {totalPages}
                </span>
                {page < totalPages && (
                  <Link className="underline" href={pageHref(page + 1)}>
                    Next →
                  </Link>
                )}
              </div>
            </div>
          )
        )}
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
