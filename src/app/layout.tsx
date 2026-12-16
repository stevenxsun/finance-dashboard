import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import FilterPersistence from "@/components/FilterPersistence";
import Nav from "@/components/Nav";
import TabShell from "@/components/TabShell";
import {
  FALLBACK_ACCOUNT_OPTIONS,
  sortAccountOptions,
  type AccountOption,
} from "@/lib/account-options";
import { listAccounts } from "@/lib/queries";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Finance Dashboard",
  description: "Private personal finance dashboard",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Account options for the shared filter bar come from the accounts table
  // so new accounts appear automatically. The layout also renders on auth
  // pages and when the DB is unconfigured, so fall back quietly there.
  let accountOptions: AccountOption[] = FALLBACK_ACCOUNT_OPTIONS;
  try {
    accountOptions = sortAccountOptions(
      (await listAccounts()).map((a) => ({ slug: a.slug, name: a.name, kind: a.kind })),
    );
    if (accountOptions.length === 0) accountOptions = FALLBACK_ACCOUNT_OPTIONS;
  } catch {
    // Keep the fallback options; pages surface DB errors themselves.
  }
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <Suspense fallback={null}>
          <Nav />
          <FilterPersistence />
        </Suspense>
        <main className="mx-auto w-full max-w-7xl px-4 py-6">
          <Suspense fallback={null}>
            <TabShell accounts={accountOptions} />
          </Suspense>
          {children}
        </main>
      </body>
    </html>
  );
}
