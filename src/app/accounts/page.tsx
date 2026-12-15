import DbError from "@/components/DbError";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { formatMoney } from "@/lib/format";
import { getLatestBalances, getPeriodBalances, getYearMatrix, listTransactions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const get = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const account = get("account") ?? "offset";
  const from = get("from") ?? "2019-01-01";
  const to = get("to") ?? "2026-12-31";
  try {
    const [balances, matrix, periodBalances, ledger] = await Promise.all([
      getLatestBalances(),
      getYearMatrix(),
      getPeriodBalances(from, to),
      listTransactions({ accountSlug: account, from, to, page: 1, pageSize: 100 }),
    ]);
    const years = [...new Set(matrix.map((m) => m.year))].sort();
    const cell = (year: string, slug: string) => matrix.find((m) => m.year === year && m.accountSlug === slug);
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Accounts</h1>
        <div className="grid gap-4 md:grid-cols-2">
          {balances.map((b) => (
            <section key={b.account.id} className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
              <h2 className="font-semibold">{b.account.name}</h2>
              <p className="text-sm text-neutral-500">{b.count.toLocaleString()} transactions · {b.minDate ?? "-"} to {b.maxDate ?? "-"}</p>
              <p className="mt-2 text-xl font-semibold">{b.latestBalanceCents === null ? "-" : formatMoney(b.latestBalanceCents)}</p>
              <p className="text-xs text-neutral-500">Latest balance {b.latestDate ?? ""}</p>
            </section>
          ))}
        </div>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Year-over-year (income / spend net / net)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-neutral-500">
                  <th className="py-1">Year</th><th>Offset income</th><th>Offset spend</th><th>Offset net</th>
                  <th>Card income</th><th>Card spend</th><th>Card net</th><th>Combined net</th>
                </tr>
              </thead>
              <tbody>
                {years.map((year) => {
                  const off = cell(year, "offset");
                  const cc = cell(year, "credit-card");
                  const combined = (off?.netCents ?? 0) + (cc?.netCents ?? 0);
                  return (
                    <tr key={year} className="border-t border-neutral-100 dark:border-neutral-800">
                      <td className="py-1.5 font-medium">{year}</td>
                      <td>{formatMoney(off?.incomeCents ?? 0)}</td>
                      <td>{formatMoney(off?.spendNetCents ?? 0)}</td>
                      <td>{formatMoney(off?.netCents ?? 0)}</td>
                      <td>{formatMoney(cc?.incomeCents ?? 0)}</td>
                      <td>{formatMoney(cc?.spendNetCents ?? 0)}</td>
                      <td>{formatMoney(cc?.netCents ?? 0)}</td>
                      <td className="font-semibold">{formatMoney(combined)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Period balances &amp; ledger</h2>
          <form method="get" action="/accounts" className="mb-3 flex flex-wrap items-end gap-2 text-sm">
            <label className="flex flex-col gap-1"><span className="text-xs text-neutral-500">Account</span>
              <select name="account" defaultValue={account} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
                <option value="offset">Hopkin Offset</option>
                <option value="credit-card">ANZ Credit Card</option>
              </select>
            </label>
            <label className="flex flex-col gap-1"><span className="text-xs text-neutral-500">From</span>
              <input type="date" name="from" defaultValue={from} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
            </label>
            <label className="flex flex-col gap-1"><span className="text-xs text-neutral-500">To</span>
              <input type="date" name="to" defaultValue={to} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
            </label>
            <button className="rounded-md bg-neutral-900 px-3 py-1.5 text-white dark:bg-white dark:text-neutral-900">Apply</button>
          </form>
          <ul className="mb-3 space-y-1 text-sm">
            {periodBalances.map((p) => (
              <li key={p.account.id}>
                {p.account.name}: start {p.startBalanceCents === null ? "-" : formatMoney(p.startBalanceCents)} → end {p.endBalanceCents === null ? "-" : formatMoney(p.endBalanceCents)}
              </li>
            ))}
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-neutral-500"><th className="py-1">Date</th><th>Description</th><th>Category</th><th className="text-right">Amount</th><th className="text-right">Balance</th></tr></thead>
              <tbody>
                {ledger.rows.map((r) => (
                  <tr key={r.id} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="whitespace-nowrap py-1.5">{r.date}</td>
                    <td>{r.description}</td>
                    <td>{r.categoryName}</td>
                    <td className="text-right">{r.isDebit ? "-" : "+"}{formatMoney(r.amountCents)}</td>
                    <td className="text-right">{r.balanceCents === null ? "-" : formatMoney(r.balanceCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500">Showing first {ledger.rows.length} of {ledger.total.toLocaleString()} in period. Use Transactions for full filtering and editing.</p>
        </section>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
