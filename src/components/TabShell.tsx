"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import FiltersBar from "@/components/FiltersBar";
import { buildTabHref } from "@/lib/shared-filters";

export const TABS = [
  { href: "/", label: "Overview" },
  { href: "/trends", label: "Trends" },
  { href: "/transactions", label: "Transactions" },
  { href: "/accounts", label: "Accounts" },
];

/**
 * Persistent tab shell for the four main views: one tab bar plus the shared
 * filter bar, mounted once in the layout so filter state survives tab
 * switches. Hidden on Import/Settings (separate destinations) and on the
 * auth pages. Tab links carry the shared filters via buildTabHref.
 */
export default function TabShell() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (!TABS.some((t) => t.href === pathname)) return null;

  const currentParams = new URLSearchParams(searchParams.toString());

  return (
    <div className="mb-4">
      <nav aria-label="Dashboard views" className="mb-3 flex flex-wrap gap-1 border-b border-neutral-200 pb-2 dark:border-neutral-800">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={buildTabHref(tab.href, currentParams)}
            aria-current={pathname === tab.href ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm ${
              pathname === tab.href
                ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <FiltersBar />
    </div>
  );
}
