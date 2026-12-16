import Link from "next/link";
import DbError from "@/components/DbError";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { getLatestBalances, getPeriodBalances, getYearMatrix, listTransactions } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parseFilters(params);
  // The ledger shows one account at a time (page-specific `ledger` param).
  // It follows a specific shared account selection, otherwise defaults to
  // the offset account. Period defaults to full history.
  const ledgerParam = Array.isArray(params.ledger) ? params.ledger[0] : params.ledger;
  const account =
    ledgerParam === "credit-card" || ledgerParam === "offset"
      ? ledgerParam
      : filters.account === "credit-card"
        ? "credit-card"
        : "offset";
  const from = filters.from ?? "2019-01-01";
  const to = filters.to ?? "2026-12-31";
  const ledgerHref = (slug: string) => {
    const s = new URLSearchParams();
    if (filters.from) s.set("from", filters.from);
    if (filters.to) s.set("to", filters.to);
    if (filters.account !== "all") s.set("account", filters.account);
    if (filters.operating) s.set("operating", "1");
    s.set("ledger", slug);
    return `/accounts?${s.toString()}`;
  };
  const ledgerPill = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`;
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
          <h2 className="mb-2 font-semibold">Year-over-year (earned / living / non-op net / net)</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-neutral-500">
                  <th className="py-1">Year</th>
                  <th>Offset earned</th><th>Offset living</th><th>Offset non-op</th><th>Offset net</th>
                  <th>Card earned</th><th>Card living</th><th>Card non-op</th><th>Card net</th>
                  <th>Combined net</th>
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
                      <td>{formatMoney(off?.earnedCents ?? 0)}</td>
                      <td>{formatMoney(off?.livingCents ?? 0)}</td>
                      <td>{formatMoney(off?.nonOperatingNetCents ?? 0)}</td>
                      <td>{formatMoney(off?.netCents ?? 0)}</td>
                      <td>{formatMoney(cc?.earnedCents ?? 0)}</td>
                      <td>{formatMoney(cc?.livingCents ?? 0)}</td>
                      <td>{formatMoney(cc?.nonOperatingNetCents ?? 0)}</td>
                      <td>{formatMoney(cc?.netCents ?? 0)}</td>
                      <td className="font-semibold">{formatMoney(combined)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500">Net = earned − living + non-operating net. Internal card repayments are excluded.</p>
        </section>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Period balances &amp; ledger</h2>
          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 text-neutral-500">Ledger account:</span>
            <Link className={ledgerPill(account === "offset")} href={ledgerHref("offset")}>Hopkin Offset</Link>
            <Link className={ledgerPill(account === "credit-card")} href={ledgerHref("credit-card")}>ANZ Credit Card</Link>
            <span className="ml-2 text-neutral-500">Period {from} to {to} (shared filters above)</span>
          </div>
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
