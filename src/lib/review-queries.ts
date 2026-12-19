import { count, desc, eq, ne } from "drizzle-orm";
import { getDb } from "./db/client";
import { accounts, categories, transactions } from "./db/schema";
import { UNCATEGORISED } from "./holistic";
import { listCategories } from "./queries";
import {
  attachSuggestions,
  buildEvidence,
  buildPatternEvidence,
  groupUncategorised,
  queueTotals,
  sortQueue,
  type EvidenceRow,
  type MerchantQueueItem,
  type QueueSort,
  type QueueTotals,
  type ReviewTxRow,
} from "./review-queue";

/**
 * DB access for the Uncategorised review queue. The queue always covers
 * ALL uncategorised transactions (it is a work queue, not a filtered
 * view), grouped in JS by normalised merchant key — at ~16k rows this is
 * a couple of indexed scans, and the grouping logic stays unit-testable.
 */

export async function getUncategorisedCount(): Promise<number> {
  const db = getDb();
  const rows = await db
    .select({ n: count() })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(eq(categories.name, UNCATEGORISED));
  return rows[0]?.n ?? 0;
}

export interface ReviewData {
  items: MerchantQueueItem[];
  totals: QueueTotals;
  byAccount: { slug: string; name: string; count: number }[];
  totalTransactions: number;
}

export async function getReviewData(sort: QueueSort): Promise<ReviewData> {
  const db = getDb();
  const [uncatRows, evidenceRows, accountRows, totalRows] = await Promise.all([
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        description: transactions.description,
        merchant: transactions.merchant,
        amountCents: transactions.amountCents,
        isDebit: transactions.isDebit,
        accountId: transactions.accountId,
        accountSlug: accounts.slug,
        accountName: accounts.name,
        hasSingleOverride: transactions.hasSingleOverride,
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(eq(categories.name, UNCATEGORISED))
      .orderBy(desc(transactions.date), desc(transactions.createdAt)),
    db
      .select({
        merchant: transactions.merchant,
        categoryName: categories.name,
        n: count(),
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .where(ne(categories.name, UNCATEGORISED))
      .groupBy(transactions.merchant, categories.name),
    db
      .select({ slug: accounts.slug, name: accounts.name, n: count() })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(eq(categories.name, UNCATEGORISED))
      .groupBy(accounts.slug, accounts.name),
    db.select({ n: count() }).from(transactions),
  ]);

  const rows: ReviewTxRow[] = uncatRows;
  const evidence: EvidenceRow[] = evidenceRows.map((r) => ({
    merchant: r.merchant,
    categoryName: r.categoryName,
    count: r.n,
  }));
  const categoryFlows = new Map((await getReviewCategories()).map((c) => [c.name, c.flowType]));
  const items = sortQueue(
    attachSuggestions(groupUncategorised(rows), buildEvidence(evidence), buildPatternEvidence(evidence), categoryFlows),
    sort,
  );
  return {
    items,
    totals: queueTotals(items),
    byAccount: accountRows
      .map((r) => ({ slug: r.slug, name: r.name, count: r.n }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    totalTransactions: totalRows[0]?.n ?? 0,
  };
}

export interface UncategorisedPage {
  rows: ReviewTxRow[];
  total: number;
  page: number;
  pageSize: number;
}

/** Flat per-transaction view of the queue, newest first. */
export async function getUncategorisedTransactionsPage(page: number, pageSize = 50): Promise<UncategorisedPage> {
  const db = getDb();
  const safePage = Math.max(1, page);
  const [rows, totalRows] = await Promise.all([
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        description: transactions.description,
        merchant: transactions.merchant,
        amountCents: transactions.amountCents,
        isDebit: transactions.isDebit,
        accountId: transactions.accountId,
        accountSlug: accounts.slug,
        accountName: accounts.name,
        hasSingleOverride: transactions.hasSingleOverride,
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(eq(categories.name, UNCATEGORISED))
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(pageSize)
      .offset((safePage - 1) * pageSize),
    db
      .select({ n: count() })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .where(eq(categories.name, UNCATEGORISED)),
  ]);
  return { rows, total: totalRows[0]?.n ?? 0, page: safePage, pageSize };
}

export async function getReviewCategories() {
  const cats = await listCategories();
  return cats
    .filter((c) => c.name !== UNCATEGORISED)
    .map((c) => ({ id: c.id, name: c.name, flowType: c.flowType }));
}
