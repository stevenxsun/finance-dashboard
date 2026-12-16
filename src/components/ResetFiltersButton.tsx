"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FILTER_STORAGE_KEY, stripSharedFilters } from "@/lib/shared-filters";

/**
 * Clears the resettable filters back to defaults: removes the localStorage
 * copy and replaces the URL with the shared keys, `flow`, and pagination
 * stripped. Page-local search state (for example `q`, `category`, `type`,
 * and `edited`) is kept, so Reset returns the shared view to defaults
 * without discarding the current page's search controls.
 */
export default function ResetFiltersButton() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();

  function reset() {
    window.localStorage.removeItem(FILTER_STORAGE_KEY);
    const next = stripSharedFilters(new URLSearchParams(searchParams.toString()));
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <button
      type="button"
      onClick={reset}
      className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
    >
      Reset filters
    </button>
  );
}
