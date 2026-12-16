"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import FiltersBar from "@/components/FiltersBar";
import type { AccountOption } from "@/lib/account-options";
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
export default function TabShell({ accounts }: { accounts: AccountOption[] }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Optimistic active tab: highlight the clicked tab immediately instead of
  // waiting for the navigation (and its server render) to commit.
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);
  if (!TABS.some((t) => t.href === pathname)) return null;

  const currentParams = new URLSearchParams(searchParams.toString());
  const activeHref = pendingHref ?? pathname;

  return (
    <div className="mb-4">
      <nav aria-label="Dashboard views" className="mb-3 flex flex-wrap gap-1 border-b border-neutral-200 pb-2 dark:border-neutral-800">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={buildTabHref(tab.href, currentParams)}
            onClick={() => setPendingHref(tab.href)}
            aria-current={pathname === tab.href ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
              activeHref === tab.href
                ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <FiltersBar accounts={accounts} />
    </div>
  );
}
