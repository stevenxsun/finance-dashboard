import DbError from "@/components/DbError";
import { CategoryPie, FlowMonthlyChart } from "@/components/Charts";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { getCategoryTotals, getFlowSummary, getLatestBalances, getMonthlySeries, type CategoryTotal } from "@/lib/queries";

export const dynamic = "force-dynamic";

function TopCategories({ rows, emptyText }: { rows: CategoryTotal[]; emptyText: string }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500">{emptyText}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {rows.map((c) => (
        <li key={c.categoryId} className="flex justify-between gap-2">
          <span>{c.categoryName}</span>
          <span className="whitespace-nowrap">{formatMoney(c.netCents)}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseFilters(params);
  try {
    const [summary, monthly, categoryTotals, balances] = await Promise.all([
      getFlowSummary(filters),
      getMonthlySeries(filters),
      // Full picture per flow; the operating toggle only dims the
      // non-operating block below rather than hiding its categories.
      getCategoryTotals({ ...filters, operatingOnly: false }),
      getLatestBalances(),
    ]);
    const topEarned = categoryTotals.filter((c) => c.flowType === "earned_income" && c.netCents !== 0).slice(0, 6);
    const livingTotals = categoryTotals.filter((c) => c.flowType === "living_expense");
    const topLiving = livingTotals.filter((c) => c.netCents > 0).slice(0, 12);
    const topNonOp = categoryTotals.filter((c) => c.flowType === "non_operating" && c.netCents !== 0).slice(0, 6);
    const savingsRate =
      summary.savingsRate === null ? "—" : `${(summary.savingsRate * 100).toFixed(1)}%`;
    const blockClass = "rounded-lg border border-neutral-200 p-4 dark:border-neutral-800";
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-semibold">Overview</h1>
          <span className="text-sm text-neutral-500">{summary.transactionCount.toLocaleString()} transactions in period</span>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <section className={blockClass}>
            <h2 className="text-sm font-semibold text-green-700 dark:text-green-400">Earned income</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.earned.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500">
              Salary and other earned credits, net of any earned-category debits
            </p>
            <TopCategories rows={topEarned} emptyText="No earned income in this period." />
          </section>

          <section className={blockClass}>
            <h2 className="text-sm font-semibold text-red-700 dark:text-red-400">Living expenses</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.living.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500">
              Normal family-life spend, net of refunds ({formatMoney(summary.living.creditsCents)} credited back)
            </p>
            <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
                <p className="text-xs text-neutral-500">Operating surplus</p>
                <p className="font-semibold">{formatMoney(summary.operatingSurplusCents)}</p>
              </div>
              <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
                <p className="text-xs text-neutral-500">Savings rate</p>
                <p className="font-semibold">{savingsRate}</p>
              </div>
            </div>
            <TopCategories rows={topLiving.slice(0, 6)} emptyText="No living expenses in this period." />
          </section>

          <section className={`${blockClass} ${filters.operating ? "opacity-60" : ""}`}>
            <h2 className="text-sm font-semibold text-purple-700 dark:text-purple-400">Non-operating flows</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.nonOperating.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500">
              In {formatMoney(summary.nonOperating.creditsCents)} · Out {formatMoney(summary.nonOperating.debitsCents)} ·
              neither income nor expenses (investment &amp; family transfers, loans)
            </p>
            {filters.operating ? (
              <p className="text-sm text-neutral-500">
                Excluded by the Operating filter. Turn it off to include these flows in the chart and totals.
              </p>
            ) : (
              <TopCategories rows={topNonOp} emptyText="No non-operating flows in this period." />
            )}
            <p className="mt-3 text-xs text-neutral-500">
              Internal card repayments excluded everywhere: {formatMoney(summary.internal.debitsCents)} out ·{" "}
              {formatMoney(summary.internal.creditsCents)} in. Reclassify anything in the wrong block via Transactions
              (category edit) or Settings (category flow type).
            </p>
          </section>
        </div>

        <section className={blockClass}>
          <h2 className="mb-2 font-semibold">Monthly earned vs living{filters.operating ? "" : ", with non-operating net"}</h2>
          <FlowMonthlyChart data={monthly} showNonOperating={!filters.operating} />
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className={blockClass}>
            <h2 className="mb-2 font-semibold">Living spend by category</h2>
            <CategoryPie data={livingTotals} />
            <div className="mt-2">
              <TopCategories rows={topLiving} emptyText="No living spend in this period." />
            </div>
          </section>
          <section className={blockClass}>
            <h2 className="mb-2 font-semibold">Latest balances</h2>
            <ul className="space-y-3 text-sm">
              {balances.map((b) => (
                <li key={b.account.id} className="flex items-center justify-between">
                  <span>
                    {b.account.name}
                    <span className="block text-xs text-neutral-500">
                      {b.count.toLocaleString()} transactions · {b.minDate ?? "-"} to {b.maxDate ?? "-"}
                    </span>
                  </span>
                  <span className="font-semibold">
                    {b.latestBalanceCents === null ? "-" : formatMoney(b.latestBalanceCents)}
                    <span className="block text-xs font-normal text-neutral-500">{b.latestDate ?? ""}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
