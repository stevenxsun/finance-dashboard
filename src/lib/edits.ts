import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "./db/client";
import { categories, categoryEdits, merchantRules, transactions } from "./db/schema";
import { defaultFlowTypeForCategoryName, type FlowType } from "./flow-types";
import { merchantKey } from "./merchant";

export interface CategoryRef {
  id: string;
  name: string;
  flowType: FlowType;
}

/**
 * Fetch or create a category. New categories get the flow type chosen by
 * the caller, or the name-based default (see flow-types.ts) — unknowns land
 * in living_expense so they surface in living totals until reclassified.
 */
export async function getOrCreateCategory(name: string, flowType?: FlowType): Promise<CategoryRef> {
  const db = getDb();
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Category name is required");
  const existing = await db.select().from(categories).where(eq(categories.name, trimmed)).limit(1);
  if (existing[0]) return { id: existing[0].id, name: existing[0].name, flowType: existing[0].flowType };
  const inserted = await db
    .insert(categories)
    .values({ name: trimmed, isCustom: true, flowType: flowType ?? defaultFlowTypeForCategoryName(trimmed) })
    .onConflictDoNothing({ target: categories.name })
    .returning({ id: categories.id, name: categories.name, flowType: categories.flowType });
  if (inserted[0]) return inserted[0];
  const again = await db.select().from(categories).where(eq(categories.name, trimmed)).limit(1);
  return { id: again[0].id, name: again[0].name, flowType: again[0].flowType };
}

async function applyToTransactions(
  txIds: string[],
  newCategoryId: string,
  newCategoryFlowType: FlowType,
  scope: "single" | "merchant" | "revert" | "import",
  groupId: string,
  setSingleOverride: boolean | null,
): Promise<number> {
  const db = getDb();
  if (txIds.length === 0) return 0;
  const current = await db
    .select({ id: transactions.id, categoryId: transactions.categoryId })
    .from(transactions)
    .where(inArray(transactions.id, txIds));
  const changed = current.filter((t) => t.categoryId !== newCategoryId);
  for (const tx of changed) {
    await db
      .update(transactions)
      .set({
        categoryId: newCategoryId,
        // Kept in sync with the category's flow type for export/back-compat;
        // calculations read categories.flow_type directly.
        isInternal: newCategoryFlowType === "internal",
        ...(setSingleOverride === null ? {} : { hasSingleOverride: setSingleOverride }),
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, tx.id));
    await db.insert(categoryEdits).values({
      transactionId: tx.id,
      scope,
      groupId,
      prevCategoryId: tx.categoryId,
      newCategoryId,
    });
  }
  return changed.length;
}

export interface EditResult {
  changed: number;
  groupId: string;
  categoryName: string;
}

/** Apply a category change to one transaction, or to all of its merchant's transactions on the account. */
export async function applyCategoryEdit(params: {
  transactionId: string;
  categoryName: string;
  scope: "single" | "merchant";
}): Promise<EditResult> {
  const db = getDb();
  const txRows = await db.select().from(transactions).where(eq(transactions.id, params.transactionId)).limit(1);
  const tx = txRows[0];
  if (!tx) throw new Error("Transaction not found");
  const category = await getOrCreateCategory(params.categoryName);
  const groupId = randomUUID();

  if (params.scope === "single") {
    const changed = await applyToTransactions([tx.id], category.id, category.flowType, "single", groupId, true);
    return { changed, groupId, categoryName: category.name };
  }

  // Merchant scope: all transactions for this merchant on this account,
  // except those with a single override. Upsert the merchant rule.
  const key = merchantKey(tx.merchant);
  const candidates = await db
    .select({ id: transactions.id, merchant: transactions.merchant, hasSingleOverride: transactions.hasSingleOverride })
    .from(transactions)
    .where(eq(transactions.accountId, tx.accountId));
  const targetIds = candidates
    .filter((c) => merchantKey(c.merchant) === key && !c.hasSingleOverride)
    .map((c) => c.id);

  await db
    .insert(merchantRules)
    .values({ accountId: tx.accountId, merchantKey: key, categoryId: category.id, source: "manual" })
    .onConflictDoUpdate({
      target: [merchantRules.accountId, merchantRules.merchantKey],
      set: { categoryId: category.id, source: "manual" },
    });

  const changed = await applyToTransactions(targetIds, category.id, category.flowType, "merchant", groupId, false);
  return { changed, groupId, categoryName: category.name };
}

export async function revertTransaction(transactionId: string): Promise<EditResult> {
  const db = getDb();
  const txRows = await db.select().from(transactions).where(eq(transactions.id, transactionId)).limit(1);
  const tx = txRows[0];
  if (!tx) throw new Error("Transaction not found");
  const catRows = await db.select().from(categories).where(eq(categories.id, tx.originalCategoryId)).limit(1);
  const groupId = randomUUID();
  const changed = await applyToTransactions(
    [tx.id],
    tx.originalCategoryId,
    catRows[0]?.flowType ?? "living_expense",
    "revert",
    groupId,
    false,
  );
  return { changed, groupId, categoryName: catRows[0]?.name ?? "" };
}

/** Reverse the newest edit group. Returns number of transactions restored. */
export async function undoLastEdit(): Promise<{ changed: number; groupId: string | null }> {
  const db = getDb();
  const latest = await db
    .select()
    .from(categoryEdits)
    .orderBy(desc(categoryEdits.createdAt))
    .limit(1);
  if (!latest[0]) return { changed: 0, groupId: null };
  const groupId = latest[0].groupId;
  const group = await db.select().from(categoryEdits).where(eq(categoryEdits.groupId, groupId));
  const undoGroupId = randomUUID();
  let changed = 0;
  for (const edit of group) {
    const txRows = await db.select().from(transactions).where(eq(transactions.id, edit.transactionId)).limit(1);
    const tx = txRows[0];
    if (!tx || tx.categoryId !== edit.newCategoryId) continue;
    const prevCat = await db.select().from(categories).where(eq(categories.id, edit.prevCategoryId)).limit(1);
    await db
      .update(transactions)
      .set({
        categoryId: edit.prevCategoryId,
        isInternal: prevCat[0]?.flowType === "internal",
        hasSingleOverride: edit.prevCategoryId !== tx.originalCategoryId && edit.scope === "single" ? tx.hasSingleOverride : edit.prevCategoryId !== tx.originalCategoryId ? tx.hasSingleOverride : false,
        updatedAt: new Date(),
      })
      .where(eq(transactions.id, tx.id));
    await db.insert(categoryEdits).values({
      transactionId: tx.id,
      scope: "undo",
      groupId: undoGroupId,
      prevCategoryId: edit.newCategoryId,
      newCategoryId: edit.prevCategoryId,
    });
    changed += 1;
  }
  // If the undone group was a merchant edit, restore the rule to the previous
  // category when all edits shared one previous category; otherwise delete it.
  if (group[0]?.scope === "merchant" && changed > 0) {
    const txRows = await db.select().from(transactions).where(eq(transactions.id, group[0].transactionId)).limit(1);
    const tx = txRows[0];
    if (tx) {
      const prevIds = new Set(group.map((g) => g.prevCategoryId));
      const key = merchantKey(tx.merchant);
      if (prevIds.size === 1) {
        const [prevId] = [...prevIds];
        await db
          .insert(merchantRules)
          .values({ accountId: tx.accountId, merchantKey: key, categoryId: prevId, source: "manual" })
          .onConflictDoUpdate({
            target: [merchantRules.accountId, merchantRules.merchantKey],
            set: { categoryId: prevId, source: "manual" },
          });
      } else {
        await db
          .delete(merchantRules)
          .where(and(eq(merchantRules.accountId, tx.accountId), eq(merchantRules.merchantKey, key)));
      }
    }
  }
  return { changed, groupId };
}

export async function resetAllEdits(): Promise<{ reset: number }> {
  const db = getDb();
  const all = await db
    .select({ id: transactions.id, categoryId: transactions.categoryId, originalCategoryId: transactions.originalCategoryId })
    .from(transactions);
  const catRows = await db.select().from(categories);
  const flowById = new Map(catRows.map((c) => [c.id, c.flowType]));
  let reset = 0;
  for (const tx of all) {
    if (tx.categoryId !== tx.originalCategoryId) {
      await db
        .update(transactions)
        .set({
          categoryId: tx.originalCategoryId,
          isInternal: flowById.get(tx.originalCategoryId) === "internal",
          hasSingleOverride: false,
          updatedAt: new Date(),
        })
        .where(eq(transactions.id, tx.id));
      reset += 1;
    }
  }
  await db.update(transactions).set({ hasSingleOverride: false });
  await db.delete(categoryEdits);
  await db.delete(merchantRules).where(eq(merchantRules.source, "manual"));
  await db.delete(merchantRules).where(eq(merchantRules.source, "import"));
  return { reset };
}
