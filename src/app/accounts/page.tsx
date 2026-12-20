import { Fragment } from "react";
import Link from "next/link";
import DbError from "@/components/DbError";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { parseFilters } from "@/lib/filter-params";
import { formatMoney } from "@/lib/format";
import { sortAccountOptions } from "@/lib/account-options";
import { resolveAccountsPeriod } from "@/lib/accounts-period";
import { getLatestBalances, getPeriodBalances, getYearMatrix, listAccounts, listTransactions } from "@/lib/queries";
import { parseSortDirection } from "@/lib/statement-order";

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
  // the first account (offset-style accounts sort first). Period defaults
  // to full history. Account list comes from the DB so new accounts work.
  const ledgerParam = Array.isArray(params.ledger) ? params.ledger[0] : params.ledger;
  const sortDirection = parseSortDirection(Array.isArray(params.sort) ? params.sort[0] : params.sort);
  const ledgerHref = (slug: string) => {
    const s = new URLSearchParams();
    if (filters.from) s.set("from", filters.from);
    if (filters.to) s.set("to", filters.to);
    if (filters.account !== "all") s.set("account", filters.account);
    if (filters.operating) s.set("operating", "1");
    if (sortDirection === "asc") s.set("sort", "asc");
    s.set("ledger", slug);
    return `/accounts?${s.toString()}`;
  };
  const sortHref = (dir: "asc" | "desc") => {
    const s = new URLSearchParams();
    if (filters.from) s.set("from", filters.from);
    if (filters.to) s.set("to", filters.to);
    if (filters.account !== "all") s.set("account", filters.account);
    if (filters.operating) s.set("operating", "1");
    if (dir === "asc") s.set("sort", "asc");
    if (ledgerParam) s.set("ledger", ledgerParam);
    const qs = s.toString();
    return qs ? `/accounts?${qs}` : "/accounts";
  };
  const ledgerPill = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`;
  try {
    const accountOptions = sortAccountOptions(
      (await listAccounts()).map((a) => ({ slug: a.slug, name: a.name, kind: a.kind })),
    );
    const slugs = new Set(accountOptions.map((a) => a.slug));
    const account =
      ledgerParam && slugs.has(ledgerParam)
        ? ledgerParam
        : slugs.has(filters.account)
          ? filters.account
          : (accountOptions[0]?.slug ?? "offset");
    const [balances, matrix] = await Promise.all([getLatestBalances(), getYearMatrix()]);
    // Missing shared-filter bounds resolve to the data's actual span, so
    // "All time" includes older accounts (e.g. a card last used in 2017)
    // instead of silently clipping them to a hardcoded window.
    const period = resolveAccountsPeriod(
      filters,
      balances.map((b) => ({ minDate: b.minDate, maxDate: b.maxDate })),
    );
    const { from, to } = period;
    const [periodBalances, ledger] = await Promise.all([
      getPeriodBalances(from, to),
      listTransactions({ accountSlug: account, from, to, page: 1, pageSize: 100, sortDirection }),
    ]);
    const orderedBalances = sortAccountOptions(balances.map((b) => ({ ...b.account, balance: b }))).map(
      (o) => o.balance,
    );
    const orderedPeriodBalances = sortAccountOptions(
      periodBalances.map((p) => ({ ...p.account, period: p })),
    ).map((o) => o.period);
    const years = [...new Set(matrix.map((m) => m.year))].sort();
    const cell = (year: string, slug: string) => matrix.find((m) => m.year === year && m.accountSlug === slug);
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Accounts</h1>
        <div className="grid gap-4 md:grid-cols-2">
          {orderedBalances.map((b) => (
            <section
              key={b.account.id}
              className={`rounded-lg border p-4 ${b.account.slug === account ? "border-neutral-900 dark:border-white" : "border-neutral-200 dark:border-neutral-800"}`}
            >
              <h2 className="font-semibold">
                <Link className="underline-offset-2 hover:underline" href={ledgerHref(b.account.slug)}>
                  {b.account.name}
                </Link>
              </h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">{b.count.toLocaleString()} transactions · {b.minDate ?? "-"} to {b.maxDate ?? "-"}</p>
              <p className="mt-2 text-xl font-semibold">{b.latestBalanceCents === null ? "-" : formatMoney(b.latestBalanceCents)}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Latest balance {b.latestDate ?? ""}</p>
              <p className="mt-2 text-xs">
                <Link className="underline" href={ledgerHref(b.account.slug)}>
                  {b.account.slug === account ? "Ledger shown below" : "View ledger"}
                </Link>
              </p>
            </section>
          ))}
        </div>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Year-over-year (earned / living / mortgage / non-op net / net)</h2>
          {/* Mobile: one card per year, accounts with activity listed inside */}
          <ul className="space-y-2 sm:hidden">
            {years.map((year) => {
              const combined = accountOptions.reduce(
                (sum, a) => sum + (cell(year, a.slug)?.netCents ?? 0),
                0,
              );
              const activeAccounts = accountOptions.filter((a) => {
                const c = cell(year, a.slug);
                return c && (c.earnedCents !== 0 || c.livingCents !== 0 || c.mortgageCents !== 0 || c.nonOperatingNetCents !== 0 || c.netCents !== 0);
              });
              return (
                <li key={year} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-base font-semibold">{year}</span>
                    <span className="text-right">
                      <span className="block text-xs text-neutral-500 dark:text-neutral-400">Combined net</span>
                      <span className="font-semibold whitespace-nowrap">{formatMoney(combined)}</span>
                    </span>
                  </div>
                  {activeAccounts.length === 0 && (
                    <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">No activity recorded.</p>
                  )}
                  {activeAccounts.map((a) => {
                    const c = cell(year, a.slug);
                    const rows: Array<[string, number, boolean]> = [
                      ["Earned", c?.earnedCents ?? 0, false],
                      ["Living", c?.livingCents ?? 0, false],
                      ["Mortgage", c?.mortgageCents ?? 0, false],
                      ["Non-op net", c?.nonOperatingNetCents ?? 0, false],
                      ["Net", c?.netCents ?? 0, true],
                    ];
                    return (
                      <div key={a.slug} className="mt-3 rounded-md bg-neutral-100 px-2.5 py-2 dark:bg-neutral-900">
                        <p className="font-medium">{a.name}</p>
                        <dl className="mt-1 space-y-0.5">
                          {rows.map(([label, cents, strong]) => (
                            <div key={label} className={`flex items-baseline justify-between gap-3 ${strong ? "border-t border-neutral-200 pt-1 dark:border-neutral-700" : ""}`}>
                              <dt className="text-xs text-neutral-500 dark:text-neutral-400">{label}</dt>
                              <dd className={`whitespace-nowrap ${strong ? "font-semibold" : ""}`}>{formatMoney(cents)}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    );
                  })}
                </li>
              );
            })}
            {years.length === 0 && (
              <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No yearly data yet.</li>
            )}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-neutral-500 dark:text-neutral-400">
                  <th className="py-1" rowSpan={2}>Year</th>
                  {accountOptions.map((a) => (
                    <th key={a.slug} colSpan={5} className="max-w-40 truncate px-2" title={a.name}>
                      {a.name}
                    </th>
                  ))}
                  <th rowSpan={2}>Combined net</th>
                </tr>
                <tr className="text-left text-neutral-500 dark:text-neutral-400">
                  {accountOptions.map((a) => (
                    <Fragment key={a.slug}>
                      <th className="px-2 font-normal">Earned</th>
                      <th className="px-2 font-normal">Living</th>
                      <th className="px-2 font-normal">Mortgage</th>
                      <th className="px-2 font-normal">Non-op</th>
                      <th className="px-2 font-normal">Net</th>
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {years.map((year) => {
                  const combined = accountOptions.reduce(
                    (sum, a) => sum + (cell(year, a.slug)?.netCents ?? 0),
                    0,
                  );
                  return (
                    <tr key={year} className="border-t border-neutral-100 dark:border-neutral-800">
                      <td className="py-1.5 font-medium">{year}</td>
                      {accountOptions.map((a) => {
                        const c = cell(year, a.slug);
                        return (
                          <Fragment key={a.slug}>
                            <td className="px-2">{formatMoney(c?.earnedCents ?? 0)}</td>
                            <td className="px-2">{formatMoney(c?.livingCents ?? 0)}</td>
                            <td className="px-2">{formatMoney(c?.mortgageCents ?? 0)}</td>
                            <td className="px-2">{formatMoney(c?.nonOperatingNetCents ?? 0)}</td>
                            <td className="px-2">{formatMoney(c?.netCents ?? 0)}</td>
                          </Fragment>
                        );
                      })}
                      <td className="font-semibold">{formatMoney(combined)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">Net = earned − living − mortgage + non-operating net. Internal card repayments are excluded.</p>
        </section>
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Period balances &amp; ledger</h2>
          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 text-neutral-500 dark:text-neutral-400">Ledger account:</span>
            {accountOptions.map((a) => (
              <Link key={a.slug} className={ledgerPill(account === a.slug)} href={ledgerHref(a.slug)}>
                {a.name}
              </Link>
            ))}
            <span className="ml-2 text-neutral-500 dark:text-neutral-400">Period {period.label}</span>
            <span className="ml-auto flex items-center gap-1.5">
              <span className="text-neutral-500 dark:text-neutral-400">Order:</span>
              <Link className={ledgerPill(sortDirection === "desc")} href={sortHref("desc")}>Newest first</Link>
              <Link className={ledgerPill(sortDirection === "asc")} href={sortHref("asc")}>Oldest first</Link>
            </span>
          </div>
          <ul className="mb-3 space-y-1 text-sm">
            {orderedPeriodBalances.map((p) => (
              <li key={p.account.id}>
                {p.account.name}: start {p.startBalanceCents === null ? "-" : formatMoney(p.startBalanceCents)} → end {p.endBalanceCents === null ? "-" : formatMoney(p.endBalanceCents)}
              </li>
            ))}
          </ul>
          <ul className="space-y-2 sm:hidden">
            {ledger.rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">{r.date}</span>
                  <span className="font-semibold whitespace-nowrap">{r.isDebit ? "-" : "+"}{formatMoney(r.amountCents)}</span>
                </div>
                <p className="mt-1 [overflow-wrap:anywhere]">{r.description}</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{r.categoryName}</p>
                <div className="mt-2 flex items-center justify-between gap-3 rounded-md bg-neutral-100 px-2.5 py-1.5 dark:bg-neutral-900">
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">Balance after</span>
                  <span className={`text-sm font-semibold whitespace-nowrap ${r.balanceSource === "computed" ? "italic" : ""}`}>
                    {r.balanceAfterCents === null ? "-" : formatMoney(r.balanceAfterCents)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-neutral-500 dark:text-neutral-400"><th className="py-1">Date</th><th>Description</th><th>Category</th><th className="text-right">Amount</th><th className="text-right" title="Balance after this transaction (per account timeline)">Balance</th></tr></thead>
              <tbody>
                {ledger.rows.map((r) => (
                  <tr key={r.id} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="whitespace-nowrap py-1.5">{r.date}</td>
                    <td>{r.description}</td>
                    <td>{r.categoryName}</td>
                    <td className="text-right">{r.isDebit ? "-" : "+"}{formatMoney(r.amountCents)}</td>
                    <td
                      className={`text-right text-neutral-500 dark:text-neutral-400 ${r.balanceSource === "computed" ? "italic" : ""}`}
                      title={r.balanceSource === "computed" ? "Computed from transaction history" : undefined}
                    >
                      {r.balanceAfterCents === null ? "-" : formatMoney(r.balanceAfterCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">Showing first {ledger.rows.length} of {ledger.total.toLocaleString()} in period. Use Transactions for full filtering and editing. Balance is after each transaction on the account&apos;s full timeline — statement balances where provided, otherwise computed to reconcile with them.</p>
        </section>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
