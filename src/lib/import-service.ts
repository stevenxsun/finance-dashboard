import { count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db/client";
import { accounts, categories, categoryEdits, importBatches, merchantRules, transactions } from "./db/schema";
import { getOrCreateCategory } from "./edits";
import { isDirectionAllowed, type FlowType } from "./flow-types";
import { assignSourceHashes } from "./hash";
import { UNCATEGORISED } from "./holistic";
import { balanceWarnings, coverageWarnings, suggestCategory, type RuleLike } from "./parsers/categorize";
import type { ParseResult } from "./parsers/types";

export const confirmRowSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(1).max(2000),
  merchant: z.string().min(1).max(500),
  amountCents: z.number().int().positive(),
  isDebit: z.boolean(),
  balanceCents: z.number().int().nullable(),
  categoryName: z.string().min(1).max(200),
  raw: z.record(z.string(), z.string()).optional(),
});
export type ConfirmRow = z.infer<typeof confirmRowSchema>;

export interface PreviewRow extends ConfirmRow {
  sourceHash: string;
  status: "new" | "duplicate";
  suggestedSource: string;
}

export interface PreviewResult {
  format: string;
  detectedAccount: string;
  accountSlug: string;
  rows: PreviewRow[];
  warnings: string[];
  summary: { parsed: number; newRows: number; duplicates: number };
}

async function loadRulesAndCategories() {
  const db = getDb();
  const ruleRows = await db
    .select({
      accountSlug: accounts.slug,
      merchantKey: merchantRules.merchantKey,
      isPattern: merchantRules.isPattern,
      categoryName: categories.name,
    })
    .from(merchantRules)
    .innerJoin(accounts, eq(merchantRules.accountId, accounts.id))
    .innerJoin(categories, eq(merchantRules.categoryId, categories.id));
  const catRows = await db.select({ name: categories.name, flowType: categories.flowType }).from(categories);
  return {
    rules: ruleRows as RuleLike[],
    categoryNames: catRows.map((c) => c.name),
    categoryFlows: new Map(catRows.map((c) => [c.name, c.flowType])),
  };
}

export async function buildPreview(parse: ParseResult, accountSlug: string): Promise<PreviewResult> {
  const db = getDb();
  const { rules, categoryNames, categoryFlows } = await loadRulesAndCategories();
  const hashed = assignSourceHashes(
    parse.rows.map((r) => ({
      accountSlug,
      date: r.date,
      amountCents: r.amountCents,
      isDebit: r.isDebit,
      description: r.description,
      balanceCents: r.balanceCents,
      merchant: r.merchant,
      csvCategory: r.csvCategory,
      raw: r.raw,
    })),
  );

  const hashes = hashed.map((h) => h.sourceHash);
  const existing = new Set<string>();
  for (let i = 0; i < hashes.length; i += 500) {
    const chunk = hashes.slice(i, i + 500);
    if (chunk.length === 0) continue;
    const found = await db
      .select({ sourceHash: transactions.sourceHash })
      .from(transactions)
      .where(inArray(transactions.sourceHash, chunk));
    for (const f of found) existing.add(f.sourceHash);
  }

  const rows: PreviewRow[] = hashed.map((h) => {
    const suggestion = suggestCategory(
      { accountSlug, merchant: h.merchant, description: h.description, csvCategory: h.csvCategory, isDebit: h.isDebit },
      rules,
      categoryNames,
      categoryFlows,
    );
    return {
      date: h.date,
      description: h.description,
      merchant: h.merchant,
      amountCents: h.amountCents,
      isDebit: h.isDebit,
      balanceCents: h.balanceCents,
      categoryName: suggestion.category,
      raw: h.raw,
      sourceHash: h.sourceHash,
      status: existing.has(h.sourceHash) ? "duplicate" : "new",
      suggestedSource: suggestion.source,
    };
  });

  const acctRows = await db.select().from(accounts).where(eq(accounts.slug, accountSlug)).limit(1);
  const coverage = acctRows[0]
    ? await db
        .select({
          minDate: sql<string | null>`MIN(${transactions.date})::text`,
          maxDate: sql<string | null>`MAX(${transactions.date})::text`,
          n: count(),
        })
        .from(transactions)
        .where(eq(transactions.accountId, acctRows[0].id))
    : [{ minDate: null, maxDate: null, n: 0 }];

  const warnings = [
    ...parse.warnings,
    ...balanceWarnings(parse.rows),
    ...coverageWarnings(parse.rows, {
      minDate: coverage[0]?.minDate ?? null,
      maxDate: coverage[0]?.maxDate ?? null,
      count: coverage[0]?.n ?? 0,
    }),
  ];

  return {
    format: parse.format,
    detectedAccount: parse.detectedAccount,
    accountSlug,
    rows,
    warnings,
    summary: {
      parsed: rows.length,
      newRows: rows.filter((r) => r.status === "new").length,
      duplicates: rows.filter((r) => r.status === "duplicate").length,
    },
  };
}

export interface ConfirmResult {
  batchId: string;
  inserted: number;
  skippedDuplicate: number;
}

export async function confirmImport(params: {
  accountSlug: string;
  filename: string;
  fileSha256: string;
  format: string;
  rows: ConfirmRow[];
  warnings: string[];
}): Promise<ConfirmResult> {
  const db = getDb();
  const acctRows = await db.select().from(accounts).where(eq(accounts.slug, params.accountSlug)).limit(1);
  if (!acctRows[0]) throw new Error(`Unknown account: ${params.accountSlug}`);
  const account = acctRows[0];

  await getOrCreateCategory(UNCATEGORISED);
  const hashed = assignSourceHashes(
    params.rows.map((r) => ({
      accountSlug: params.accountSlug,
      date: r.date,
      amountCents: r.amountCents,
      isDebit: r.isDebit,
      description: r.description,
      balanceCents: r.balanceCents,
      merchant: r.merchant,
      categoryName: r.categoryName,
      raw: r.raw,
    })),
  );

  const batch = await db
    .insert(importBatches)
    .values({
      accountId: account.id,
      filename: params.filename,
      fileSha256: params.fileSha256,
      format: params.format,
      rowsParsed: params.rows.length,
      status: "committed",
      warnings: params.warnings,
    })
    .returning({ id: importBatches.id });
  const batchId = batch[0].id;

  let inserted = 0;
  let skipped = 0;
  const categoryCache = new Map<string, { id: string; name: string; flowType: string }>();
  const CHUNK = 200;
  for (let i = 0; i < hashed.length; i += CHUNK) {
    const chunk = hashed.slice(i, i + CHUNK);
    const values = [];
    for (const h of chunk) {
      let cat = categoryCache.get(h.categoryName);
      if (!cat) {
        cat = await getOrCreateCategory(h.categoryName);
        categoryCache.set(h.categoryName, cat);
      }
      // Direction rule: a category that does not accept this row's
      // direction (e.g. a debit assigned to an earned-income
      // category in the preview) falls back to Uncategorised.
      if (!isDirectionAllowed(cat.name, cat.flowType as FlowType, h.isDebit)) {
        let uncat = categoryCache.get(UNCATEGORISED);
        if (!uncat) {
          uncat = await getOrCreateCategory(UNCATEGORISED);
          categoryCache.set(UNCATEGORISED, uncat);
        }
        cat = uncat;
      }
      values.push({
        sourceHash: h.sourceHash,
        accountId: account.id,
        date: h.date,
        description: h.description,
        merchant: h.merchant,
        amountCents: h.amountCents,
        isDebit: h.isDebit,
        balanceCents: h.balanceCents,
        originalCategoryId: cat.id,
        categoryId: cat.id,
        hasSingleOverride: false,
        isInternal: cat.flowType === "internal",
        importBatchId: batchId,
        raw: h.raw ?? null,
      });
    }
    const result = await db
      .insert(transactions)
      .values(values)
      .onConflictDoNothing({ target: transactions.sourceHash })
      .returning({ id: transactions.id });
    inserted += result.length;
    skipped += values.length - result.length;
  }

  await db
    .update(importBatches)
    .set({ rowsInserted: inserted, rowsSkippedDuplicate: skipped })
    .where(eq(importBatches.id, batchId));

  return { batchId, inserted, skippedDuplicate: skipped };
}

export async function listImportBatches() {
  const db = getDb();
  return db
    .select({
      id: importBatches.id,
      filename: importBatches.filename,
      format: importBatches.format,
      rowsParsed: importBatches.rowsParsed,
      rowsInserted: importBatches.rowsInserted,
      rowsSkippedDuplicate: importBatches.rowsSkippedDuplicate,
      status: importBatches.status,
      warnings: importBatches.warnings,
      createdAt: importBatches.createdAt,
      accountName: accounts.name,
      accountSlug: accounts.slug,
    })
    .from(importBatches)
    .innerJoin(accounts, eq(importBatches.accountId, accounts.id))
    .orderBy(sql`${importBatches.createdAt} DESC`);
}

/** Delete a batch's transactions that have no category edits; flag those with edits. */
export async function rollbackBatch(batchId: string): Promise<{ deleted: number; keptWithEdits: number }> {
  const db = getDb();
  const batchRows = await db.select().from(importBatches).where(eq(importBatches.id, batchId)).limit(1);
  if (!batchRows[0]) throw new Error("Import batch not found");
  const txs = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.importBatchId, batchId));
  if (txs.length === 0) {
    await db.update(importBatches).set({ status: "rolled_back" }).where(eq(importBatches.id, batchId));
    return { deleted: 0, keptWithEdits: 0 };
  }
  const ids = txs.map((t) => t.id);
  const edited = await db
    .select({ transactionId: categoryEdits.transactionId })
    .from(categoryEdits)
    .where(inArray(categoryEdits.transactionId, ids));
  const editedSet = new Set(edited.map((e) => e.transactionId));
  const deletable = ids.filter((id) => !editedSet.has(id));
  if (deletable.length > 0) {
    await db.delete(transactions).where(inArray(transactions.id, deletable));
  }
  await db.update(importBatches).set({ status: "rolled_back" }).where(eq(importBatches.id, batchId));
  return { deleted: deletable.length, keptWithEdits: editedSet.size };
}
