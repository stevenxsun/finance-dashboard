import Link from "next/link";
import DbError from "@/components/DbError";
import { TrendLine } from "@/components/Charts";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { getCategoryMonthly, getCategoryTotals, getMerchantLeaderboard, listCategories } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseFilters(params);
  const categoryParam = Array.isArray(params.category) ? params.category[0] : params.category;
  try {
    // When the URL names a category, its monthly series can load alongside
    // the other queries instead of waiting for the category list first.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const seriesPromise =
      categoryParam && UUID_RE.test(categoryParam)
        ? getCategoryMonthly(filters, categoryParam).then(
            (r) => ({ ok: r }) as const,
            (e: unknown) => ({ err: e }) as const,
          )
        : null;
    const [categories, totals, merchants] = await Promise.all([
      listCategories(),
      getCategoryTotals(filters),
      getMerchantLeaderboard(filters),
    ]);
    const selected = categories.find((c) => c.id === categoryParam) ?? categories[0];
    let series: Awaited<ReturnType<typeof getCategoryMonthly>> = [];
    if (selected) {
      if (seriesPromise && selected.id === categoryParam) {
        const result = await seriesPromise;
        if ("err" in result) throw result.err;
        series = result.ok;
      } else {
        series = await getCategoryMonthly(filters, selected.id);
      }
    }
    const qs = new URLSearchParams();
    if (filters.from) qs.set("from", filters.from);
    if (filters.to) qs.set("to", filters.to);
    if (filters.account !== "all") qs.set("account", filters.account);
    if (filters.operating) qs.set("operating", "1");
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
            <h2 className="font-semibold">Monthly trend</h2>
            <form method="get" action="/trends" className="ml-auto flex gap-2">
              {filters.from && <input type="hidden" name="from" value={filters.from} />}
              {filters.to && <input type="hidden" name="to" value={filters.to} />}
              <input type="hidden" name="account" value={filters.account} />
              {filters.operating && <input type="hidden" name="operating" value="1" />}
              <select name="category" defaultValue={selected?.id} className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900">
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <button className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white dark:bg-white dark:text-neutral-900">View</button>
            </form>
          </div>
          <TrendLine data={series} />
        </section>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="mb-2 font-semibold">Category totals</h2>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-neutral-500"><th className="py-1">Category</th><th>Spend</th><th>Income</th><th>Count</th></tr></thead>
              <tbody>
                {totals.map((t) => (
                  <tr key={t.categoryId} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="py-1.5"><Link className="underline" href={txQs({ category: t.categoryId })}>{t.categoryName}</Link></td>
                    <td>{formatMoney(t.spendCents)}</td>
                    <td>{formatMoney(t.incomeCents)}</td>
                    <td>{t.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            <h2 className="mb-2 font-semibold">Merchant leaderboard (spend)</h2>
            <table className="w-full text-sm">
              <thead><tr className="text-left text-neutral-500"><th className="py-1">Merchant</th><th>Spend</th><th>Count</th></tr></thead>
              <tbody>
                {merchants.map((m) => (
                  <tr key={m.merchant} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="py-1.5"><Link className="underline" href={txQs({ merchant: m.merchant })}>{m.merchant}</Link></td>
                    <td>{formatMoney(m.spendCents)}</td>
                    <td>{m.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
