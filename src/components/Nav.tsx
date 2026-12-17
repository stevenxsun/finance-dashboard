"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  REVIEW_COUNT_EVENT,
  createCountSync,
  reconcileServerCount,
  recordLocalCountChange,
  type CountSyncState,
} from "@/lib/review-queue";
import { buildTabHref } from "@/lib/shared-filters";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/review", label: "Review" },
  { href: "/import", label: "Import" },
  { href: "/settings", label: "Settings" },
];

/**
 * App header: title, the non-tab destinations (Review, Import, Settings)
 * and logout. The four main views live in the TabShell below. Links carry
 * the shared filters so returning to a tab keeps them applied. The
 * Review link carries a live badge with the uncategorised count: seeded
 * from the server layout, refreshed on navigation and whenever the
 * review page reports a new count after an edit.
 */
export default function Nav({ uncategorisedCount = null }: { uncategorisedCount?: number | null }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [reviewCount, setReviewCount] = useState<number | null>(uncategorisedCount);
  // The badge has three racing sources: count events from apply/undo
  // responses (immediate), the server layout prop (refreshed by
  // router.refresh(), so a payload generated before an undo can carry
  // the post-apply count), and the navigation fetch below. Events are
  // local changes; prop/fetch values reconcile against them so a
  // stale count can never revert the badge.
  const countSyncRef = useRef<CountSyncState>(createCountSync(uncategorisedCount));

  useEffect(() => {
    if (typeof uncategorisedCount !== "number") return;
    const result = reconcileServerCount(countSyncRef.current, uncategorisedCount);
    countSyncRef.current = result.state;
    if (result.adopt) setReviewCount(uncategorisedCount);
  }, [uncategorisedCount]);

  useEffect(() => {
    function onCount(event: Event) {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === "number") {
        countSyncRef.current = recordLocalCountChange(countSyncRef.current, detail);
        setReviewCount(detail);
      }
    }
    window.addEventListener(REVIEW_COUNT_EVENT, onCount);
    return () => window.removeEventListener(REVIEW_COUNT_EVENT, onCount);
  }, []);

  useEffect(() => {
    if (pathname === "/login" || pathname === "/setup") return;
    let cancelled = false;
    fetch("/api/review/count")
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!cancelled && body && typeof body.count === "number") {
          const result = reconcileServerCount(countSyncRef.current, body.count);
          countSyncRef.current = result.state;
          if (result.adopt) setReviewCount(body.count);
        }
      })
      .catch(() => {
        // Badge is best-effort; the server-seeded value stands.
      });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (pathname === "/login" || pathname === "/setup") return null;

  const currentParams = new URLSearchParams(searchParams.toString());

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="border-b border-neutral-200 dark:border-neutral-800">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-2 px-4 py-3">
        <Link
          href={buildTabHref("/", currentParams)}
          className="mr-2 font-semibold hover:underline"
          aria-label="Finance Dashboard home"
        >
          Finance Dashboard
        </Link>
        <nav className="flex flex-wrap gap-1">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={buildTabHref(link.href, currentParams)}
              className={`rounded-md px-3 py-1.5 text-sm ${
                pathname === link.href
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                  : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
              }`}
            >
              {link.label}
              {link.href === "/review" && reviewCount !== null && reviewCount > 0 && (
                <span
                  className="ml-1.5 rounded-full bg-amber-500 px-1.5 py-0.5 text-[11px] font-semibold text-white"
                  aria-label={`${reviewCount} uncategorised transactions`}
                >
                  {reviewCount.toLocaleString()}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <button
          onClick={logout}
          className="ml-auto rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700"
        >
          Log out
        </button>
      </div>
    </header>
  );
}
