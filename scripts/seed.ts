/**
 * Seed the database from the legacy finance_data.js payload.
 * Usage: npm run seed [-- /path/to/finance_data.js]
 * Safe to re-run: transactions insert on-conflict-do-nothing by source_hash.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../src/lib/db/client";
import { accounts, categories, importBatches, merchantRules, transactions } from "../src/lib/db/schema";
import { assignSourceHashes, fileSha256 } from "../src/lib/hash";
import { defaultFlowTypeForCategoryName } from "../src/lib/flow-types";
import { UNCATEGORISED } from "../src/lib/holistic";
import { merchantKey } from "../src/lib/merchant";
import { decodeSeedData, modeCategoryByMerchant } from "../src/lib/seed-decode";

const ACCOUNT_DEFS = [
  { slug: "offset", name: "Hopkin Offset", kind: "transaction", maskedLabel: "Hopkin Offset" },
  { slug: "credit-card", name: "ANZ Credit Card", kind: "credit-card", maskedLabel: "ANZ Credit Card" },
];

function expandPath(p: string): string {
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

async function main() {
  const seedPath = expandPath(
    process.argv[2] ?? process.env.SEED_FINANCE_DATA_PATH ?? "~/workspace/finance-dashboard/finance_data.js",
  );
  console.log(`Reading seed file: ${seedPath}`);
  const text = readFileSync(seedPath, "utf8");
  const rows = decodeSeedData(text);
  console.log(`Decoded ${rows.length} transactions.`);

  const db = getDb();

  // Accounts
  const accountBySlug = new Map<string, string>();
  for (const def of ACCOUNT_DEFS) {
    const inserted = await db
      .insert(accounts)
      .values(def)
      .onConflictDoNothing({ target: accounts.slug })
      .returning({ id: accounts.id, slug: accounts.slug });
    if (inserted[0]) {
      accountBySlug.set(def.slug, inserted[0].id);
    } else {
      const existing = await db.select().from(accounts).where(eq(accounts.slug, def.slug)).limit(1);
      accountBySlug.set(def.slug, existing[0].id);
    }
  }

  // Categories
  const categoryNames = new Set<string>([...rows.map((r) => r.category), UNCATEGORISED]);
  const categoryByName = new Map<string, string>();
  for (const name of categoryNames) {
    const inserted = await db
      .insert(categories)
      .values({ name, isCustom: false, flowType: defaultFlowTypeForCategoryName(name) })
      .onConflictDoNothing({ target: categories.name })
      .returning({ id: categories.id });
    if (inserted[0]) {
      categoryByName.set(name, inserted[0].id);
    } else {
      const existing = await db.select().from(categories).where(eq(categories.name, name)).limit(1);
      categoryByName.set(name, existing[0].id);
    }
  }
  console.log(`Categories ready: ${categoryByName.size}`);

  // Import batch
  const batch = await db
    .insert(importBatches)
    .values({
      accountId: accountBySlug.get("offset") as string,
      filename: "finance_data.js (seed)",
      fileSha256: fileSha256(Buffer.from(text)),
      format: "seed",
      rowsParsed: rows.length,
      status: "committed",
      warnings: ["Seed import covers both accounts; batch is anchored to the offset account."],
    })
    .returning({ id: importBatches.id });
  const batchId = batch[0].id;

  // Transactions
  const hashed = assignSourceHashes(
    rows.map((r) => ({
      accountSlug: r.accountSlug,
      date: r.date,
      amountCents: r.amountCents,
      isDebit: r.isDebit,
      description: r.description,
      balanceCents: r.balanceCents,
      merchant: r.merchant,
      category: r.category,
    })),
  );
  let insertedCount = 0;
  const CHUNK = 250;
  for (let i = 0; i < hashed.length; i += CHUNK) {
    const chunk = hashed.slice(i, i + CHUNK);
    const values = chunk.map((h) => {
      const categoryId = categoryByName.get(h.category) as string;
      return {
        sourceHash: h.sourceHash,
        accountId: accountBySlug.get(h.accountSlug) as string,
        date: h.date,
        description: h.description,
        merchant: h.merchant,
        amountCents: h.amountCents,
        isDebit: h.isDebit,
        balanceCents: h.balanceCents,
        originalCategoryId: categoryId,
        categoryId,
        hasSingleOverride: false,
        isInternal: defaultFlowTypeForCategoryName(h.category) === "internal",
        importBatchId: batchId,
        raw: null,
      };
    });
    const result = await db
      .insert(transactions)
      .values(values)
      .onConflictDoNothing({ target: transactions.sourceHash })
      .returning({ id: transactions.id });
    insertedCount += result.length;
    console.log(`  transactions ${Math.min(i + CHUNK, hashed.length)}/${hashed.length} (inserted so far: ${insertedCount})`);
  }
  const skipped = hashed.length - insertedCount;

  await db
    .update(importBatches)
    .set({ rowsInserted: insertedCount, rowsSkippedDuplicate: skipped })
    .where(eq(importBatches.id, batchId));

  // Merchant rules from mode category per (account, merchant)
  const modes = modeCategoryByMerchant(rows, merchantKey);
  let rulesInserted = 0;
  for (const [key, categoryName] of modes) {
    const [slug, mKey] = [key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)];
    const accountId = accountBySlug.get(slug);
    const categoryId = categoryByName.get(categoryName);
    if (!accountId || !categoryId || !mKey) continue;
    const result = await db
      .insert(merchantRules)
      .values({ accountId, merchantKey: mKey, categoryId, source: "seed-mode" })
      .onConflictDoNothing({ target: [merchantRules.accountId, merchantRules.merchantKey] })
      .returning({ id: merchantRules.id });
    rulesInserted += result.length;
  }

  console.log(`\nSeed complete: ${insertedCount} transactions inserted, ${skipped} skipped (already present), ${rulesInserted} merchant rules inserted.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
