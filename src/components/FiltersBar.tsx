import Link from "next/link";

export interface FilterValues {
  from?: string;
  to?: string;
  account?: string;
  operating?: boolean;
}

const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019];

function hrefWith(base: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

export default function FiltersBar({ base, values }: { base: string; values: FilterValues }) {
  const account = values.account ?? "all";
  const operating = values.operating ? "1" : undefined;
  const pill = (active: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs ${active ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`;

  return (
    <div className="mb-4 space-y-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="mr-1 text-neutral-500">Period:</span>
        <Link className={pill(!values.from && !values.to)} href={hrefWith(base, { account, operating })}>
          All time
        </Link>
        {YEARS.map((year) => (
          <Link
            key={year}
            className={pill(values.from === `${year}-01-01`)}
            href={hrefWith(base, { from: `${year}-01-01`, to: `${year}-12-31`, account, operating })}
          >
            {year}
          </Link>
        ))}
      </div>
      <form method="get" action={base} className="flex flex-wrap items-end gap-2 text-sm">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">From</span>
          <input type="date" name="from" defaultValue={values.from ?? ""} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">To</span>
          <input type="date" name="to" defaultValue={values.to ?? ""} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-500">Account</span>
          <select name="account" defaultValue={account} className="rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900">
            <option value="all">All accounts</option>
            <option value="offset">Hopkin Offset</option>
            <option value="credit-card">ANZ Credit Card</option>
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2">
          <input type="checkbox" name="operating" value="1" defaultChecked={values.operating} />
          <span className="text-xs">Operating cashflow only</span>
        </label>
        <button type="submit" className="rounded-md bg-neutral-900 px-3 py-1.5 text-white dark:bg-white dark:text-neutral-900">
          Apply
        </button>
      </form>
    </div>
  );
}
