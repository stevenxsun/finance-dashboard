import type { Metadata } from "next";
import { Suspense } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import FilterPersistence from "@/components/FilterPersistence";
import Nav from "@/components/Nav";
import TabShell from "@/components/TabShell";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Finance Dashboard",
  description: "Private personal finance dashboard",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <Suspense fallback={null}>
          <Nav />
          <FilterPersistence />
        </Suspense>
        <main className="mx-auto w-full max-w-7xl px-4 py-6">
          <Suspense fallback={null}>
            <TabShell />
          </Suspense>
          {children}
        </main>
      </body>
    </html>
  );
}
