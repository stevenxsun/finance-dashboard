"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { buildTabHref } from "@/lib/shared-filters";

const LINKS = [
  { href: "/import", label: "Import" },
  { href: "/settings", label: "Settings" },
];

/**
 * App header: title, the non-tab destinations (Import, Settings) and
 * logout. The four main views live in the TabShell below. Links carry the
 * shared filters so returning to a tab keeps them applied.
 */
export default function Nav() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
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
        <span className="mr-2 font-semibold">Finance Dashboard</span>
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
