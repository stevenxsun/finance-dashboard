import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "./db/client";
import { accounts, categories, categoryEdits, merchantRules, transactions } from "./db/schema";
import {
  allowedDirectionForCategory,
  defaultFlowTypeForCategoryName,
  isDirectionAllowed,
  resolveCategoryName,
  type FlowType,
} from "./flow-types";
import {
  exactRuleMatchesPattern,
  matchesPatternScope,
  merchantPatternKey,
  planMerchantRuleRestore,
  ruleForMerchantEdit,
  type RuleIdentity,
} from "./merchant-pattern";

/** Insert or update a merchant rule (exact or pattern) for an account. */
async function upsertMerchantRule(accountId: string, identity: RuleIdentity, categoryId: string): Promise<void> {
  const db = getDb();
  await db
    .insert(merchantRules)
    .values({ accountId, merchantKey: identity.key, isPattern: identity.isPattern, categoryId, source: "manual" })
    .onConflictDoUpdate({
      target: [merchantRules.accountId, merchantRules.merchantKey, merchantRules.isPattern],
      set: { categoryId, source: "manual" },
    });
}

/**
 * Point every exact rule under a pattern at a category, so future
 * imports of any variant agree with a pattern-scope edit (exact rules
 * otherwise win over the pattern rule at match time).
 */
async function alignExactRulesToPattern(accountId: string, patternKey: string, categoryId: string): Promise<void> {
  const db = getDb();
  const rules = await db
    .select({ id: merchantRules.id, merchantKey: merchantRules.merchantKey })
    .from(merchantRules)
    .where(and(eq(merchantRules.accountId, accountId), eq(merchantRules.isPattern, false)));
  for (const rule of rules) {
    if (!exactRuleMatchesPattern(rule.merchantKey, patternKey)) continue;
    await db.update(merchantRules).set({ categoryId, source: "manual" }).where(eq(merchantRules.id, rule.id));
  }
}

/** Delete every exact rule under a pattern (undo of an ambiguous group). */
async function deleteExactRulesForPattern(accountId: string, patternKey: string): Promise<void> {
  const db = getDb();
  const rules = await db
    .select({ id: merchantRules.id, merchantKey: merchantRules.merchantKey })
    .from(merchantRules)
    .where(and(eq(merchantRules.accountId, accountId), eq(merchantRules.isPattern, false)));
  for (const rule of rules) {
    if (!exactRuleMatchesPattern(rule.merchantKey, patternKey)) continue;
    await db.delete(merchantRules).where(eq(merchantRules.id, rule.id));
  }
}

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
  const trimmed = resolveCategoryName(name);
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
  /** Rows left untouched because the category does not accept their direction. */
  skippedDirection?: number;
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
    if (!isDirectionAllowed(category.name, category.flowType, tx.isDebit)) {
      const allowed = allowedDirectionForCategory(category.name, category.flowType);
      throw new Error(
        `"${category.name}" takes ${allowed}s only — this transaction is a ${tx.isDebit ? "debit" : "credit"}. Choose a category that accepts ${tx.isDebit ? "debits" : "credits"}.`,
      );
    }
    const changed = await applyToTransactions([tx.id], category.id, category.flowType, "single", groupId, true);
    return { changed, groupId, categoryName: category.name };
  }

  // Merchant scope: all transactions matching this merchant's pattern
  // on this account (reference-number variants included), except those
  // with a single override. Upsert the pattern rule (an exact rule for
  // digit-only merchants) and align exact rules under the pattern.
  const identity = ruleForMerchantEdit(tx.merchant);
  const candidates = await db
    .select({
      id: transactions.id,
      merchant: transactions.merchant,
      hasSingleOverride: transactions.hasSingleOverride,
      isDebit: transactions.isDebit,
    })
    .from(transactions)
    .where(eq(transactions.accountId, tx.accountId));
  const scoped = candidates.filter((c) => matchesPatternScope(c.merchant, identity.key) && !c.hasSingleOverride);
  // Direction rule: rows whose direction the category does not accept
  // are left untouched (e.g. a refund credit under a debit-only
  // merchant pattern stays for separate handling).
  const targetIds = scoped.filter((c) => isDirectionAllowed(category.name, category.flowType, c.isDebit)).map((c) => c.id);
  const skippedDirection = scoped.length - targetIds.length;

  await upsertMerchantRule(tx.accountId, identity, category.id);
  if (identity.isPattern) await alignExactRulesToPattern(tx.accountId, identity.key, category.id);

  const changed = await applyToTransactions(targetIds, category.id, category.flowType, "merchant", groupId, false);
  return { changed, groupId, categoryName: category.name, skippedDirection };
}

export interface ReviewMerchantEditResult extends EditResult {
  /** Uncategorised rows left untouched because they carry a single override. */
  skippedOverride: number;
  /** Uncategorised rows left untouched because the category rejects their direction. */
  skippedDirection: number;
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
 * of a merchant pattern (matched by pattern key, across all accounts) in
 * one edit group, upserting the pattern rule per account so future
 * imports of any reference-number variant match. Rows with a single
 * override are respected (skipped), exactly as merchant-scope edits
 * treat them. Already-categorised rows of the pattern are not touched —
 * the queue's contract is its N uncategorised rows. One groupId across
 * accounts means one Undo reverses the lot.
 */
export async function applyReviewMerchantEdit(params: {
  merchantKeyValue: string;
  categoryName: string;
}): Promise<ReviewMerchantEditResult> {
  const db = getDb();
  // The queue sends the group's pattern key; recomputing the pattern of
  // it is idempotent, and also maps a legacy exact key to its pattern.
  const patternKey = merchantPatternKey(params.merchantKeyValue);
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
  const group = candidates.filter((c) => matchesPatternScope(c.merchant, patternKey));
  if (group.length === 0) throw new Error("No uncategorised transactions for this merchant");
  const noOverride = group.filter((c) => !c.hasSingleOverride);
  const skippedOverride = group.length - noOverride.length;
  // Direction rule: rows whose direction the category does not accept
  // stay in the queue for separate handling.
  const targets = noOverride.filter((c) => isDirectionAllowed(category.name, category.flowType, c.isDebit));
  const skippedDirection = noOverride.length - targets.length;
  if (targets.length === 0) {
    const allowed = allowedDirectionForCategory(category.name, category.flowType);
    throw new Error(`"${category.name}" takes ${allowed}s only — none of this merchant's queued transactions match.`);
  }

  const identity = ruleForMerchantEdit(group[0].merchant);
  const accountIds = [...new Set(group.map((c) => c.accountId))];
  for (const accountId of accountIds) {
    await upsertMerchantRule(accountId, identity, category.id);
    if (identity.isPattern) await alignExactRulesToPattern(accountId, identity.key, category.id);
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
    skippedDirection,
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
  // (account, pattern) rule: when the group's edits for that pattern
  // shared one previous category the rule goes back to it (exact rules
  // under the pattern are realigned too); otherwise the prior rule
  // state cannot be reconstructed and the rules are deleted.
  // Review-queue merchant edits span accounts under one group, so this
  // runs per account rather than only for the first edit's account.
  if (group[0]?.scope === "merchant" && changed > 0) {
    const txIds = [...new Set(group.map((g) => g.transactionId))];
    const txRows = await db
      .select({ id: transactions.id, merchant: transactions.merchant, accountId: transactions.accountId })
      .from(transactions)
      .where(inArray(transactions.id, txIds));
    const txById = new Map(txRows.map((t) => [t.id, t]));
    const plan = planMerchantRuleRestore(
      group.flatMap((edit) => {
        const tx = txById.get(edit.transactionId);
        return tx ? [{ accountId: tx.accountId, merchant: tx.merchant, prevCategoryId: edit.prevCategoryId }] : [];
      }),
    );
    for (const entry of plan) {
      if (entry.action === "set" && entry.categoryId) {
        await upsertMerchantRule(entry.accountId, { key: entry.key, isPattern: entry.isPattern }, entry.categoryId);
        if (entry.isPattern) await alignExactRulesToPattern(entry.accountId, entry.key, entry.categoryId);
      } else {
        await db
          .delete(merchantRules)
          .where(
            and(
              eq(merchantRules.accountId, entry.accountId),
              eq(merchantRules.merchantKey, entry.key),
              eq(merchantRules.isPattern, entry.isPattern),
            ),
          );
        if (entry.isPattern) await deleteExactRulesForPattern(entry.accountId, entry.key);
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
