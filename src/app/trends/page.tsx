import Link from "next/link";
import AutoSubmitForm from "@/components/AutoSubmitForm";
import DbError from "@/components/DbError";
import { TrendLine } from "@/components/Charts";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import {
  FLOW_TYPES,
  FLOW_TYPE_BADGE_CLASSES,
  FLOW_TYPE_LABELS,
  FLOW_TYPE_SHORT_LABELS,
  parseFlowTypeParam,
} from "@/lib/flow-types";
import { formatMoney } from "@/lib/format";
import { GRANULARITY_LABELS, chartGranularity } from "@/lib/chart-series";
import {
  getCategorySeries,
  getCategoryTotals,
  getDateRange,
  getMerchantLeaderboard,
  listCategories,
} from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = { ...parseFilters(params), flowType: parseFlowTypeParam(params.flow) };
  const categoryParam = Array.isArray(params.category) ? params.category[0] : params.category;
  try {
    // Chart granularity scales with the period span (yearly for long
    // ranges, monthly for a year, weekly for short ranges).
    const range = await getDateRange(filters);
    const from = filters.from ?? range.minDate;
    const to = filters.to ?? range.maxDate;
    const granularity = from && to ? chartGranularity(from, to) : "month";
    // When the URL names a category, its series can load alongside the
    // other queries instead of waiting for the category list first.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const seriesPromise =
      categoryParam && UUID_RE.test(categoryParam) && from && to
        ? getCategorySeries(filters, categoryParam, granularity, from, to).then(
            (r) => ({ ok: r }) as const,
            (e: unknown) => ({ err: e }) as const,
          )
        : null;
    const [categories, totals, merchants] = await Promise.all([
      listCategories(),
      getCategoryTotals(filters),
      getMerchantLeaderboard(filters),
    ]);
    const pickerCategories = filters.flowType
      ? categories.filter((c) => c.flowType === filters.flowType)
      : categories;
    const selected =
      pickerCategories.find((c) => c.id === categoryParam) ??
      categories.find((c) => c.id === categoryParam) ??
      pickerCategories[0] ??
      categories[0];
    let series: Awaited<ReturnType<typeof getCategorySeries>> = [];
    if (selected && from && to) {
      if (seriesPromise && selected.id === categoryParam) {
        const result = await seriesPromise;
        if ("err" in result) throw result.err;
        series = result.ok;
      } else {
        series = await getCategorySeries(filters, selected.id, granularity, from, to);
      }
    }
    const qs = new URLSearchParams();
    if (filters.from) qs.set("from", filters.from);
    if (filters.to) qs.set("to", filters.to);
    if (filters.account !== "all") qs.set("account", filters.account);
    if (filters.operating) qs.set("operating", "1");
    if (filters.flowType) qs.set("flow", filters.flowType);
    const txQs = (extra: Record<string, string>) => {
      const s = new URLSearchParams(qs);
      for (const [k, v] of Object.entries(extra)) s.set(k, v);
      return `/transactions?${s.toString()}`;
    };
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Category &amp; merchant trends</h1>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{GRANULARITY_LABELS[granularity]} trend</h2>
            <AutoSubmitForm action="/trends" className="ml-auto flex min-w-0 flex-wrap gap-2">
              {filters.from && <input type="hidden" name="from" value={filters.from} />}
              {filters.to && <input type="hidden" name="to" value={filters.to} />}
              <input type="hidden" name="account" value={filters.account} />
              {filters.operating && <input type="hidden" name="operating" value="1" />}
              <select name="flow" defaultValue={filters.flowType ?? ""} key={`flow-${filters.flowType ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900">
                <option value="">All flows</option>
                {FLOW_TYPES.map((ft) => (
                  <option key={ft} value={ft}>{FLOW_TYPE_LABELS[ft]}</option>
                ))}
              </select>
              <select name="category" defaultValue={selected?.id} key={`category-${selected?.id ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900">
                {pickerCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <button type="submit" className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white dark:bg-white dark:text-neutral-900">Apply</button>
            </AutoSubmitForm>
          </div>
          <TrendLine data={series} granularity={granularity} />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="min-w-0 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="mb-2 font-semibold">Category totals</h2>
            {/* Mobile: stacked cards, no sideways scrolling */}
            <ul className="space-y-2 sm:hidden">
              {totals.map((t) => (
                <li key={t.categoryId} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      <Link className="font-medium underline" href={txQs({ category: t.categoryId })}>{t.categoryName}</Link>{" "}
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] whitespace-nowrap ${FLOW_TYPE_BADGE_CLASSES[t.flowType]}`}>{FLOW_TYPE_SHORT_LABELS[t.flowType]}</span>
                    </span>
                    <span className="text-right">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">Net</span>
                      <span className="font-semibold whitespace-nowrap">{formatMoney(t.netCents)}</span>
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
                    <span className="min-w-0 rounded-md bg-neutral-100 px-1 py-1.5 dark:bg-neutral-900">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">In</span>
                      <span className="block text-xs font-medium whitespace-nowrap tabular-nums">{formatMoney(t.creditsCents)}</span>
                    </span>
                    <span className="min-w-0 rounded-md bg-neutral-100 px-1 py-1.5 dark:bg-neutral-900">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">Out</span>
                      <span className="block text-xs font-medium whitespace-nowrap tabular-nums">{formatMoney(t.debitsCents)}</span>
                    </span>
                    <span className="min-w-0 rounded-md bg-neutral-100 px-1 py-1.5 dark:bg-neutral-900">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">Count</span>
                      <span className="block text-xs font-medium whitespace-nowrap tabular-nums">{t.count}</span>
                    </span>
                  </div>
                </li>
              ))}
              {totals.length === 0 && (
                <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No category totals for this period.</li>
              )}
            </ul>
            <div className="hidden overflow-x-auto overscroll-x-contain sm:block">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="text-left text-neutral-500 dark:text-neutral-400"><th className="px-2 py-1">Category</th><th className="px-2">Flow</th><th className="px-2 text-right">In</th><th className="px-2 text-right">Out</th><th className="px-2 text-right">Net</th><th className="px-2 text-right">Count</th></tr></thead>
              <tbody>
                {totals.map((t) => (
                  <tr key={t.categoryId} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="px-2 py-1.5"><Link className="underline" href={txQs({ category: t.categoryId })}>{t.categoryName}</Link></td>
                    <td className="px-2"><span className={`rounded-full border px-1.5 py-0.5 text-[10px] ${FLOW_TYPE_BADGE_CLASSES[t.flowType]}`}>{FLOW_TYPE_SHORT_LABELS[t.flowType]}</span></td>
                    <td className="px-2 text-right whitespace-nowrap">{formatMoney(t.creditsCents)}</td>
                    <td className="px-2 text-right whitespace-nowrap">{formatMoney(t.debitsCents)}</td>
                    <td className="px-2 text-right whitespace-nowrap">{formatMoney(t.netCents)}</td>
                    <td className="px-2 text-right">{t.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
          <section className="min-w-0 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="mb-2 font-semibold">Merchant leaderboard (spend)</h2>
            {/* Mobile: stacked cards, no sideways scrolling */}
            <ul className="space-y-2 sm:hidden">
              {merchants.map((m) => (
                <li key={m.merchant} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <Link className="font-medium underline" href={txQs({ merchant: m.merchant })}>{m.merchant}</Link>
                    </span>
                    <span className="text-right">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">Spend</span>
                      <span className="font-semibold whitespace-nowrap">{formatMoney(m.spendCents)}</span>
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{m.count} transaction{m.count === 1 ? "" : "s"}</p>
                </li>
              ))}
              {merchants.length === 0 && (
                <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No merchant spend for this period.</li>
              )}
            </ul>
            <div className="hidden overflow-x-auto overscroll-x-contain sm:block">
            <table className="w-full min-w-[420px] text-sm">
              <thead><tr className="text-left text-neutral-500 dark:text-neutral-400"><th className="px-2 py-1">Merchant</th><th className="px-2 text-right">Spend</th><th className="px-2 text-right">Count</th></tr></thead>
              <tbody>
                {merchants.map((m) => (
                  <tr key={m.merchant} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="px-2 py-1.5 [overflow-wrap:anywhere]"><Link className="underline" href={txQs({ merchant: m.merchant })}>{m.merchant}</Link></td>
                    <td className="px-2 text-right whitespace-nowrap">{formatMoney(m.spendCents)}</td>
                    <td className="px-2 text-right">{m.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </section>
        </div>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
