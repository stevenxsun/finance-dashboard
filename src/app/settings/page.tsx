import { count, sql } from "drizzle-orm";
import DbError from "@/components/DbError";
import SettingsClient from "@/components/SettingsClient";
import { DatabaseNotConfiguredError, getDb, isDatabaseConfigured } from "@/lib/db/client";
import { categories, categoryEdits, importBatches, merchantRules, transactions } from "@/lib/db/schema";
import { getLatestBalances, listCategories, listMerchantRules } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  if (!isDatabaseConfigured()) {
    return <DbError message="DATABASE_URL is not set." />;
  }
  try {
    const db = getDb();
    const [cats, rules, balances, txCount, catCount, ruleCount, editCount, batchCount, catTxCounts, catRuleCounts] = await Promise.all([
      listCategories(),
      listMerchantRules(),
      getLatestBalances(),
      db.select({ n: count() }).from(transactions),
      db.select({ n: count() }).from(categories),
      db.select({ n: count() }).from(merchantRules),
      db.select({ n: count() }).from(categoryEdits),
      db.select({ n: count() }).from(importBatches),
      db
        .select({
          categoryId: transactions.categoryId,
          debits: sql<number>`COUNT(*) FILTER (WHERE ${transactions.isDebit})::int`,
          credits: sql<number>`COUNT(*) FILTER (WHERE NOT ${transactions.isDebit})::int`,
        })
        .from(transactions)
        .groupBy(transactions.categoryId),
      db
        .select({ categoryId: merchantRules.categoryId, n: count() })
        .from(merchantRules)
        .groupBy(merchantRules.categoryId),
    ]);
    const txByCategory = new Map(catTxCounts.map((r) => [r.categoryId, r]));
    const rulesByCategory = new Map(catRuleCounts.map((r) => [r.categoryId, r.n]));
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <section className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
          <h2 className="mb-2 font-semibold">Database status</h2>
          <ul className="space-y-1">
            <li>{(txCount[0]?.n ?? 0).toLocaleString()} transactions · {catCount[0]?.n ?? 0} categories · {(ruleCount[0]?.n ?? 0).toLocaleString()} merchant rules · {(editCount[0]?.n ?? 0).toLocaleString()} category edits · {batchCount[0]?.n ?? 0} import batches</li>
            {balances.map((b) => (
              <li key={b.account.id}>{b.account.name}: {b.count.toLocaleString()} transactions, {b.minDate ?? "-"} to {b.maxDate ?? "-"}</li>
            ))}
          </ul>
        </section>
        <SettingsClient
          categories={cats.map((c) => ({
            id: c.id,
            name: c.name,
            isCustom: c.isCustom,
            flowType: c.flowType,
            debitCount: txByCategory.get(c.id)?.debits ?? 0,
            creditCount: txByCategory.get(c.id)?.credits ?? 0,
            ruleCount: rulesByCategory.get(c.id) ?? 0,
          }))}
          rules={rules.map((r) => ({ id: r.id, merchantKey: r.merchantKey, isPattern: r.isPattern, source: r.source, accountName: r.accountName, categoryName: r.categoryName }))}
        />
      </div>
    );
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) return <DbError message={error.message} />;
    throw error;
  }
}
