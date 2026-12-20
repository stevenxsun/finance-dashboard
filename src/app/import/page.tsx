import DbError from "@/components/DbError";
import ImportClient from "@/components/ImportClient";
import RollbackButton from "@/components/RollbackButton";
import { DatabaseNotConfiguredError } from "@/lib/db/client";
import { sortAccountOptions } from "@/lib/account-options";
import { listImportBatches } from "@/lib/import-service";
import { listAccounts, listCategories } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  try {
    const [categories, batches, accounts] = await Promise.all([
      listCategories(),
      listImportBatches(),
      listAccounts(),
    ]);
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Import bank statements</h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Upload an ANZ CSV export or PDF statement. You will preview parsed rows, auto-suggested categories and
            duplicates before anything is saved.
          </p>
        </div>
        <ImportClient
          categories={categories.map((c) => c.name)}
          accounts={sortAccountOptions(accounts.map((a) => ({ slug: a.slug, name: a.name, kind: a.kind })))}
        />
        <section className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Import history</h2>
          {/* Mobile: stacked cards, no sideways scrolling */}
          <ul className="space-y-2 sm:hidden">
            {batches.map((b) => (
              <li key={b.id} className="rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-xs whitespace-nowrap text-neutral-500 dark:text-neutral-400">{new Date(b.createdAt).toLocaleString("en-AU")}</span>
                  <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs whitespace-nowrap dark:border-neutral-700">{b.status}</span>
                </div>
                <p className="mt-1 font-medium [overflow-wrap:anywhere]">{b.filename}</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{b.accountName} · {b.format}</p>
                <div className="mt-2 grid grid-cols-2 gap-2 text-center">
                  <span className="rounded-md bg-neutral-100 px-2 py-1.5 dark:bg-neutral-900">
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">Inserted</span>
                    <span className="font-medium whitespace-nowrap">{b.rowsInserted}</span>
                  </span>
                  <span className="rounded-md bg-neutral-100 px-2 py-1.5 dark:bg-neutral-900">
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">Duplicates</span>
                    <span className="font-medium whitespace-nowrap">{b.rowsSkippedDuplicate}</span>
                  </span>
                </div>
                {b.status === "committed" && (
                  <div className="mt-2">
                    <RollbackButton batchId={b.id} />
                  </div>
                )}
              </li>
            ))}
            {batches.length === 0 && (
              <li className="rounded-lg border border-neutral-200 px-3 py-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">No imports yet.</li>
            )}
          </ul>
          <div className="hidden overflow-x-auto overscroll-x-contain sm:block">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-neutral-500 dark:text-neutral-400">
                  <th className="px-2 py-1">When</th><th className="px-2">File</th><th className="px-2">Account</th><th className="px-2">Format</th><th className="px-2 text-right">Inserted</th><th className="px-2 text-right">Duplicates</th><th className="px-2">Status</th><th className="px-2"></th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="px-2 py-1.5 whitespace-nowrap">{new Date(b.createdAt).toLocaleString("en-AU")}</td>
                    <td className="min-w-[220px] px-2 [overflow-wrap:anywhere]">{b.filename}</td>
                    <td className="px-2">{b.accountName}</td>
                    <td className="px-2">{b.format}</td>
                    <td className="px-2 text-right">{b.rowsInserted}</td>
                    <td className="px-2 text-right">{b.rowsSkippedDuplicate}</td>
                    <td className="px-2">{b.status}</td>
                    <td className="px-2">{b.status === "committed" && <RollbackButton batchId={b.id} />}</td>
                  </tr>
                ))}
                {batches.length === 0 && (
                  <tr><td colSpan={8} className="py-4 text-center text-neutral-500 dark:text-neutral-400">No imports yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
