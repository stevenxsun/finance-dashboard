"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  FILTER_STORAGE_KEY,
  extractSharedFilters,
  hasSharedParams,
  mergeForRestore,
  parseStoredFilters,
  sharedFiltersStorageValue,
} from "@/lib/shared-filters";

// /review is a work queue over ALL uncategorised transactions; the shared
// period/account filters do not apply there, so it neither restores nor
// mirrors them.
const SKIP_PATHS = new Set(["/login", "/setup", "/review"]);

/**
 * Mirrors the shared URL filters into localStorage and restores them on
 * load when the URL carries none. URL params always win over storage.
 * Renders nothing.
 */
export default function FilterPersistence() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const paramsString = searchParams.toString();

  useEffect(() => {
    if (SKIP_PATHS.has(pathname)) return;
    const params = new URLSearchParams(paramsString);
    if (hasSharedParams(params)) {
      const value = sharedFiltersStorageValue(extractSharedFilters(params));
      if (value === null) {
        window.localStorage.removeItem(FILTER_STORAGE_KEY);
      } else {
        window.localStorage.setItem(FILTER_STORAGE_KEY, value);
      }
      return;
    }
    const stored = parseStoredFilters(window.localStorage.getItem(FILTER_STORAGE_KEY));
    const merged = mergeForRestore(params, stored);
    if (merged) {
      router.replace(`${pathname}?${merged.toString()}`, { scroll: false });
    }
  }, [pathname, paramsString, router]);

  return null;
}
