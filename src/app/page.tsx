import DbError from "@/components/DbError";
import { CategoryPie, OverviewFlowChart } from "@/components/Charts";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { GRANULARITY_LABELS, chartGranularity, parseSeriesParam } from "@/lib/chart-series";
import { summariseMovement } from "@/lib/movement";
import {
  getCategoryTotals,
  getDateRange,
  getFlowSeries,
  getFlowSummary,
  getPeriodBalances,
  type CategoryTotal,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

function TopCategories({ rows, emptyText }: { rows: CategoryTotal[]; emptyText: string }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500 dark:text-neutral-400">{emptyText}</p>;
  return (
    <ul className="space-y-1 text-sm">
      {rows.map((c) => (
        <li key={c.categoryId} className="flex justify-between gap-2">
          <span className="min-w-0 break-words">{c.categoryName}</span>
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
  const series = parseSeriesParam(params.series);
  try {
    const range = await getDateRange(filters);
    const from = filters.from ?? range.minDate;
    const to = filters.to ?? range.maxDate;
    const granularity = from && to ? chartGranularity(from, to) : "month";
    const [summary, flowSeries, categoryTotals, balances] = await Promise.all([
      getFlowSummary(filters),
      from && to ? getFlowSeries(filters, granularity, from, to) : Promise.resolve([]),
      // Full picture per flow; the operating toggle only dims the
      // mortgage/non-operating blocks below rather than hiding categories.
      getCategoryTotals({ ...filters, operatingOnly: false }),
      from && to ? getPeriodBalances(from, to) : Promise.resolve([]),
    ]);
    const periodLabel =
      !filters.from && !filters.to
        ? "All time"
        : filters.from && filters.to && filters.from.slice(0, 4) === filters.to.slice(0, 4) &&
            filters.from.endsWith("-01-01") &&
            filters.to.endsWith("-12-31")
          ? filters.from.slice(0, 4)
          : `${from ?? "…"} to ${to ?? "…"}`;
    const topEarned = categoryTotals.filter((c) => c.flowType === "earned_income" && c.netCents !== 0).slice(0, 6);
    const livingTotals = categoryTotals.filter((c) => c.flowType === "living_expense");
    const topLiving = livingTotals.filter((c) => c.netCents > 0).slice(0, 12);
    const topMortgage = categoryTotals.filter((c) => c.flowType === "mortgage" && c.netCents !== 0).slice(0, 6);
    const topInternal = categoryTotals.filter((c) => c.flowType === "internal" && c.netCents !== 0).slice(0, 6);
    const topNonOp = categoryTotals.filter((c) => c.flowType === "non_operating" && c.netCents !== 0).slice(0, 6);
    const savingsRate =
      summary.savingsRate === null ? "—" : `${(summary.savingsRate * 100).toFixed(1)}%`;
    const blockClass = "rounded-lg border border-neutral-200 p-4 dark:border-neutral-800";
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-2xl font-semibold">Overview</h1>
          <span className="text-sm text-neutral-500 dark:text-neutral-400">{summary.transactionCount.toLocaleString()} transactions in period</span>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <section className={blockClass}>
            <h2 className="text-sm font-semibold text-green-700 dark:text-green-400">Earned income</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.earned.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Salary and other earned credits, net of any earned-category debits
            </p>
            <TopCategories rows={topEarned} emptyText="No earned income in this period." />
          </section>

          <section className={blockClass}>
            <h2 className="text-sm font-semibold text-red-700 dark:text-red-400">Living expenses</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.living.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Normal family-life spend, net of refunds ({formatMoney(summary.living.creditsCents)} credited back)
            </p>
            <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">Operating surplus</p>
                <p className="font-semibold">{formatMoney(summary.operatingSurplusCents)}</p>
              </div>
              <div className="rounded-md bg-neutral-50 p-2 dark:bg-neutral-900">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">Savings rate</p>
                <p className="font-semibold">{savingsRate}</p>
              </div>
            </div>
            <TopCategories rows={topLiving.slice(0, 6)} emptyText="No living expenses in this period." />
          </section>

          <section className={`${blockClass} ${filters.operating ? "opacity-60" : ""}`}>
            <h2 className="text-sm font-semibold text-amber-700 dark:text-amber-400">Mortgage repayments</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.mortgage.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Net repayments out: {formatMoney(summary.mortgage.debitsCents)} paid
              {summary.mortgage.creditsCents > 0
                ? ` · ${formatMoney(summary.mortgage.creditsCents)} credited back`
                : ""}
              . Tracked separately — not counted in living expenses or the operating surplus.
            </p>
            {filters.operating ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                Excluded by the Operating filter. Turn it off to include mortgage repayments in the chart.
              </p>
            ) : (
              <TopCategories rows={topMortgage} emptyText="No mortgage repayments in this period." />
            )}
          </section>

          <section className={`${blockClass} ${filters.operating ? "opacity-60" : ""}`}>
            <h2 className="text-sm font-semibold text-sky-700 dark:text-sky-400">Card repayments</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.internal.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              Net unmatched: {formatMoney(summary.internal.debitsCents)} paid from bank accounts ·{" "}
              {formatMoney(summary.internal.creditsCents)} received on cards. Internal transfers — excluded
              from every total and the chart; a non-zero net is repayments whose other side sits outside the
              imported statements.
            </p>
            {filters.operating ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                Excluded by the Operating filter. Turn it off to see card repayment detail.
              </p>
            ) : (
              <TopCategories rows={topInternal} emptyText="No card repayments in this period." />
            )}
          </section>

          <section className={`${blockClass} ${filters.operating ? "opacity-60" : ""}`}>
            <h2 className="text-sm font-semibold text-purple-700 dark:text-purple-400">Non-operating flows</h2>
            <p className="mt-1 text-2xl font-semibold">{formatMoney(summary.nonOperating.netCents)}</p>
            <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
              In {formatMoney(summary.nonOperating.creditsCents)} · Out {formatMoney(summary.nonOperating.debitsCents)} ·
              neither income nor expenses (investment &amp; family transfers, loan drawdowns)
            </p>
            {filters.operating ? (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                Excluded by the Operating filter. Turn it off to include these flows in the chart and totals.
              </p>
            ) : (
              <TopCategories rows={topNonOp} emptyText="No non-operating flows in this period." />
            )}
            <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
              Reclassify anything in the wrong block via Transactions (category edit) or Settings (category flow
              type).
            </p>
          </section>
        </div>

        <section className={blockClass}>
          <h2 className="font-semibold">Earned, living &amp; mortgage over time</h2>
          <p className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
            {GRANULARITY_LABELS[granularity]} · {periodLabel}
          </p>
          <OverviewFlowChart data={flowSeries} series={series} operating={filters.operating} granularity={granularity} />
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
            <h2 className="mb-2 font-semibold">Account movement</h2>
            <p className="mb-2 text-xs text-neutral-500 dark:text-neutral-400">
              Balance at {from ?? "…"} → {to ?? "…"} ({periodLabel}). Net change is the balance
              movement; for cards, a fall means less owed.
            </p>
            <ul className="space-y-4 text-sm">
              {balances
                .filter((b) => filters.account === "all" || b.account.slug === filters.account)
                .map((b) => {
                  const movement = summariseMovement({
                    kind: b.account.kind,
                    startBalanceCents: b.startBalanceCents,
                    endBalanceCents: b.endBalanceCents,
                    creditsCents: b.creditsCents,
                    debitsCents: b.debitsCents,
                  });
                  const net = movement.netChangeCents;
                  return (
                    <li key={b.account.id}>
                      <span className="block min-w-0 font-medium">{b.account.name}</span>
                      <span className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded bg-neutral-100 px-2 py-1.5 dark:bg-neutral-900">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">Start</span>
                        <span className="text-base font-semibold whitespace-nowrap tabular-nums sm:text-lg">
                          {b.startBalanceCents === null ? "-" : formatMoney(b.startBalanceCents)}
                        </span>
                        <span aria-hidden="true" className="text-neutral-500 dark:text-neutral-400">
                          →
                        </span>
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">End</span>
                        <span className="text-base font-semibold whitespace-nowrap tabular-nums sm:text-lg">
                          {b.endBalanceCents === null ? "-" : formatMoney(b.endBalanceCents)}
                        </span>
                      </span>
                      <span className="mt-1 grid grid-cols-3 gap-2">
                        <span className="min-w-0">
                          <span className="block text-xs text-neutral-500 dark:text-neutral-400">Credits</span>
                          <span className="block text-xs whitespace-nowrap tabular-nums sm:text-sm">
                            {formatMoney(b.creditsCents)}
                          </span>
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs text-neutral-500 dark:text-neutral-400">Debits</span>
                          <span className="block text-xs whitespace-nowrap tabular-nums sm:text-sm">
                            {formatMoney(b.debitsCents)}
                          </span>
                        </span>
                        <span className="min-w-0 text-right">
                          <span className="block text-xs text-neutral-500 dark:text-neutral-400">Net change</span>
                          <span
                            className={`block text-xs font-semibold whitespace-nowrap tabular-nums sm:text-sm ${
                              movement.favourable === null
                                ? "text-neutral-500 dark:text-neutral-400"
                                : movement.favourable
                                  ? "text-green-700 dark:text-green-400"
                                  : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {net === null
                              ? "-"
                              : `${net > 0 ? "+" : net < 0 ? "−" : ""}${formatMoney(Math.abs(net))}`}
                          </span>
                        </span>
                      </span>
                      {movement.gapCents !== null && movement.gapCents !== 0 && (
                        <span className="mt-1 block text-xs text-neutral-500 dark:text-neutral-400">
                          Statement gap: balances move {formatMoney(Math.abs(movement.gapCents))}{" "}
                          {movement.gapCents > 0 ? "more" : "less"} than the recorded transactions
                          explain.
                        </span>
                      )}
                    </li>
                  );
                })}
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
