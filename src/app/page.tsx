import DbError from "@/components/DbError";
import FiltersBar from "@/components/FiltersBar";
import { CategoryPie, MonthlyChart } from "@/components/Charts";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { getCategoryTotals, getKpis, getLatestBalances, getMonthlySeries } from "@/lib/queries";

export const dynamic = "force-dynamic";

function Kpi({ label, cents, hint }: { label: string; cents: number; hint?: string }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold">{formatMoney(cents)}</p>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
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
    const [kpis, monthly, categoryTotals, balances] = await Promise.all([
      getKpis(filters),
      getMonthlySeries(filters),
      getCategoryTotals(filters),
      getLatestBalances(),
    ]);
    const topSpend = categoryTotals.filter((c) => c.spendCents > 0).slice(0, 12);
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Overview</h1>
        <FiltersBar base="/" values={filters} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Income" cents={kpis.incomeCents} />
          <Kpi label="Spend (net of refunds)" cents={kpis.spendNetCents} hint={`Gross ${formatMoney(kpis.spendGrossCents)} · refunds ${formatMoney(kpis.refundsCents)}`} />
          <Kpi label="Net cashflow" cents={kpis.netCents} />
          <Kpi label="Credit card spend" cents={kpis.ccSpendNetCents} />
          <Kpi label="Excluded CC repayments" cents={kpis.excludedRepaymentsCents} hint="Internal transfers, not spend" />
          <Kpi label="Transactions" cents={0} hint={`${kpis.transactionCount.toLocaleString()} in period`} />
        </div>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Monthly income vs spend</h2>
          <MonthlyChart data={monthly} />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="mb-2 font-semibold">Spend by category</h2>
            <CategoryPie data={categoryTotals} />
            <ul className="mt-2 space-y-1 text-sm">
              {topSpend.map((c) => (
                <li key={c.categoryId} className="flex justify-between">
                  <span>{c.categoryName}</span>
                  <span>{formatMoney(c.spendCents)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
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
