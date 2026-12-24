import { Suspense } from "react";
import type { Metadata } from "next";
import { TabsNav, TopTabs } from "@/components/top-tabs";
import "./globals.css";

export const metadata: Metadata = { title: "Sherlock", description: "PhD research assistant" };

/**
 * Longest a request (and the background work it starts with after()) may run online, in seconds:
 * Vercel's Hobby limit. Runs fit by working in slices (RUN_LIMITS.hostedSliceMs). A literal
 * because Next reads it at build time.
 */
export const maxDuration = 300;

/** Root layout: sticky translucent header with top tabs. */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        <header className="sticky top-0 z-10 border-b border-line bg-bg/80 backdrop-blur-xl">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span className="text-lg font-bold tracking-tight">🔍 Sherlock</span>
            <Suspense fallback={<TabsNav pathname={null} />}>
              <TopTabs />
            </Suspense>
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      </body>
    </html>
  );
}
