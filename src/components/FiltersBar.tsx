"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import ResetFiltersButton from "@/components/ResetFiltersButton";
import { applySharedFilterChange, extractSharedFilters } from "@/lib/shared-filters";

const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019];

/**
 * The shared filter bar. Mounted once in the tab shell; reads and writes
 * the shared URL params (period, account, operating mode) so every tab
 * sees the same filters. Page-specific params are preserved.
 */
export default function FiltersBar() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const current = new URLSearchParams(searchParams.toString());
  const values = extractSharedFilters(current);
  const account = values.account ?? "all";

  // Optimistic period selection: highlight the clicked pill immediately
  // while the navigation commits; cleared once the URL catches up.
  const [pendingPeriod, setPendingPeriod] = useState<string | null>(null);
  useEffect(() => {
    setPendingPeriod(null);
  }, [searchParams]);
  const periodKey = (from: string | null, to: string | null) => `${from ?? ""}|${to ?? ""}`;
  const activePeriod = pendingPeriod ?? periodKey(values.from ?? null, values.to ?? null);

  const pill = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs transition-colors ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`;

  const periodHref = (from: string | null, to: string | null) =>
    `${pathname}?${applySharedFilterChange(current, { from, to }).toString()}`;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = applySharedFilterChange(current, {
      from: (form.get("from") as string) || null,
      to: (form.get("to") as string) || null,
      account: (form.get("account") as string) || "all",
      operating: form.get("operating") === "1",
    });
    startTransition(() => {
      router.push(`${pathname}?${next.toString()}`, { scroll: false });
    });
  }

  return (
    <div className="mb-4 space-y-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="mr-1 text-neutral-500">Period:</span>
        <Link
          className={pill(activePeriod === periodKey(null, null))}
          href={periodHref(null, null)}
          onClick={() => setPendingPeriod(periodKey(null, null))}
        >
          All time
        </Link>
        {YEARS.map((year) => (
          <Link
            key={year}
            className={pill(activePeriod === periodKey(`${year}-01-01`, `${year}-12-31`))}
            href={periodHref(`${year}-01-01`, `${year}-12-31`)}
            onClick={() => setPendingPeriod(periodKey(`${year}-01-01`, `${year}-12-31`))}
          >
            {year}
          </Link>
        ))}
      </div>
      <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">From</span>
          <input type="date" name="from" defaultValue={values.from ?? ""} key={`from-${values.from ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">To</span>
          <input type="date" name="to" defaultValue={values.to ?? ""} key={`to-${values.to ?? ""}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">Account</span>
          <select name="account" defaultValue={account} key={`account-${account}`} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
            <option value="all">All accounts</option>
            <option value="offset">Hopkin Offset</option>
            <option value="credit-card">ANZ Credit Card</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2">
          <input type="checkbox" name="operating" value="1" defaultChecked={values.operating} key={`operating-${values.operating ? "1" : "0"}`} />
          <span className="text-xs">Operating only (earned + living)</span>
        </label>
        <button
          type="submit"
          disabled={isPending}
          aria-busy={isPending}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-white disabled:opacity-60 dark:bg-white dark:text-neutral-900"
        >
          {isPending ? "Applying…" : "Apply"}
        </button>
        <ResetFiltersButton />
      </form>
    </div>
  );
}
