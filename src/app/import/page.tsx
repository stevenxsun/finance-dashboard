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
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-neutral-500 dark:text-neutral-400">
                  <th className="py-1">When</th><th>File</th><th>Account</th><th>Format</th><th>Inserted</th><th>Duplicates</th><th>Status</th><th></th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="whitespace-nowrap py-1.5">{new Date(b.createdAt).toLocaleString("en-AU")}</td>
                    <td>{b.filename}</td>
                    <td>{b.accountName}</td>
                    <td>{b.format}</td>
                    <td>{b.rowsInserted}</td>
                    <td>{b.rowsSkippedDuplicate}</td>
                    <td>{b.status}</td>
                    <td>{b.status === "committed" && <RollbackButton batchId={b.id} />}</td>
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
