import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "./db/client";
import { accounts, categories, categoryEdits, merchantRules, transactions } from "./db/schema";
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

export interface ReviewMerchantEditResult extends EditResult {
  /** Uncategorised rows left untouched because they carry a single override. */
  skippedOverride: number;
  /** Accounts the merchant rule was upserted for. */
  accounts: number;
  /** Ids of the transactions actually changed (for synchronous UI updates). */
  changedIds: string[];
  /** Debit/credit cents among the changed rows. */
  changedDebitCents: number;
  changedCreditCents: number;
  /** Changed rows grouped by account slug. */
  changedByAccount: { slug: string; count: number; debitCents: number; creditCents: number }[];
}

/**
 * Review-queue merchant apply: categorise every Uncategorised transaction
 * of a merchant (matched by normalised key, across all accounts) in one
 * edit group, upserting the merchant rule per account so future imports
 * match. Rows with a single override are respected (skipped), exactly as
 * merchant-scope edits treat them. Already-categorised rows of the
 * merchant are not touched — the queue's contract is its N uncategorised
 * rows. One groupId across accounts means one Undo reverses the lot.
 */
export async function applyReviewMerchantEdit(params: {
  merchantKeyValue: string;
  categoryName: string;
}): Promise<ReviewMerchantEditResult> {
  const db = getDb();
  const key = merchantKey(params.merchantKeyValue);
  const uncat = await db.select().from(categories).where(eq(categories.name, "Uncategorised")).limit(1);
  if (!uncat[0]) throw new Error("Uncategorised category not found");
  const category = await getOrCreateCategory(params.categoryName);
  if (category.id === uncat[0].id) throw new Error("Choose a category other than Uncategorised");

  const candidates = await db
    .select({
      id: transactions.id,
      merchant: transactions.merchant,
      accountId: transactions.accountId,
      accountSlug: accounts.slug,
      amountCents: transactions.amountCents,
      isDebit: transactions.isDebit,
      hasSingleOverride: transactions.hasSingleOverride,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(eq(transactions.categoryId, uncat[0].id));
  const group = candidates.filter((c) => merchantKey(c.merchant) === key);
  if (group.length === 0) throw new Error("No uncategorised transactions for this merchant");
  const targets = group.filter((c) => !c.hasSingleOverride);
  const skippedOverride = group.length - targets.length;

  const accountIds = [...new Set(group.map((c) => c.accountId))];
  for (const accountId of accountIds) {
    await db
      .insert(merchantRules)
      .values({ accountId, merchantKey: key, categoryId: category.id, source: "manual" })
      .onConflictDoUpdate({
        target: [merchantRules.accountId, merchantRules.merchantKey],
        set: { categoryId: category.id, source: "manual" },
      });
  }

  const groupId = randomUUID();
  const changed = await applyToTransactions(
    targets.map((c) => c.id),
    category.id,
    category.flowType,
    "merchant",
    groupId,
    false,
  );
  // Targets were all Uncategorised and the category differs, so every
  // target changed; report their amounts so the review UI can update its
  // totals synchronously instead of waiting for a refresh.
  const changedByAccountMap = new Map<string, { slug: string; count: number; debitCents: number; creditCents: number }>();
  let changedDebitCents = 0;
  let changedCreditCents = 0;
  for (const t of targets) {
    if (t.isDebit) changedDebitCents += t.amountCents;
    else changedCreditCents += t.amountCents;
    const entry = changedByAccountMap.get(t.accountSlug) ?? {
      slug: t.accountSlug,
      count: 0,
      debitCents: 0,
      creditCents: 0,
    };
    entry.count += 1;
    if (t.isDebit) entry.debitCents += t.amountCents;
    else entry.creditCents += t.amountCents;
    changedByAccountMap.set(t.accountSlug, entry);
  }
  return {
    changed,
    groupId,
    categoryName: category.name,
    skippedOverride,
    accounts: accountIds.length,
    changedIds: targets.map((c) => c.id),
    changedDebitCents,
    changedCreditCents,
    changedByAccount: [...changedByAccountMap.values()],
  };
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
  // If the undone group was a merchant edit, restore each affected
  // (account, merchant) rule to its previous category when that account's
  // edits shared one previous category; otherwise delete the rule.
  // Review-queue merchant edits span accounts under one group, so this
  // runs per account rather than only for the first edit's account.
  if (group[0]?.scope === "merchant" && changed > 0) {
    const txIds = [...new Set(group.map((g) => g.transactionId))];
    const txRows = await db
      .select({ id: transactions.id, merchant: transactions.merchant, accountId: transactions.accountId })
      .from(transactions)
      .where(inArray(transactions.id, txIds));
    const txById = new Map(txRows.map((t) => [t.id, t]));
    const prevByAccountKey = new Map<string, { accountId: string; key: string; prevIds: Set<string> }>();
    for (const edit of group) {
      const tx = txById.get(edit.transactionId);
      if (!tx) continue;
      const key = merchantKey(tx.merchant);
      const mapKey = `${tx.accountId}|${key}`;
      let entry = prevByAccountKey.get(mapKey);
      if (!entry) {
        entry = { accountId: tx.accountId, key, prevIds: new Set() };
        prevByAccountKey.set(mapKey, entry);
      }
      entry.prevIds.add(edit.prevCategoryId);
    }
    for (const { accountId, key, prevIds } of prevByAccountKey.values()) {
      if (prevIds.size === 1) {
        const [prevId] = [...prevIds];
        await db
          .insert(merchantRules)
          .values({ accountId, merchantKey: key, categoryId: prevId, source: "manual" })
          .onConflictDoUpdate({
            target: [merchantRules.accountId, merchantRules.merchantKey],
            set: { categoryId: prevId, source: "manual" },
          });
      } else {
        await db
          .delete(merchantRules)
          .where(and(eq(merchantRules.accountId, accountId), eq(merchantRules.merchantKey, key)));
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
