import { cache } from "react";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, sql } from "drizzle-orm";
import {
  computeRunningBalances,
  debitSignForKind,
  type RunningBalanceResult,
} from "./running-balance";
import { getDb } from "./db/client";
import { accounts, categories, merchantRules, transactions } from "./db/schema";
import { INTERNAL_CATEGORY } from "./holistic";
import { categoryNetCents, summarizeFlows, type FlowSummary, type FlowType } from "./flow-types";
import {
  fillFlowSeries,
  type ChartGranularity,
  type FlowBucketRow,
  type FlowSeriesPoint,
} from "./chart-series";

export interface Filters {
  from?: string;
  to?: string;
  accountSlug?: string; // 'all' or any accounts-table slug
  /** Restrict to earned_income + living_expense flow types. */
  operatingOnly?: boolean;
  /** Restrict to a single flow type (page-specific filter). */
  flowType?: FlowType;
}

function conditions(f: Filters) {
  const conds = [];
  if (f.from) conds.push(gte(transactions.date, f.from));
  if (f.to) conds.push(lte(transactions.date, f.to));
  if (f.accountSlug && f.accountSlug !== "all") conds.push(eq(accounts.slug, f.accountSlug));
  if (f.flowType) {
    conds.push(eq(categories.flowType, f.flowType));
  } else if (f.operatingOnly) {
    conds.push(sql`${categories.flowType} IN ('earned_income', 'living_expense')`);
  }
  return conds.length ? and(...conds) : undefined;
}

/**
 * Earned / living / non-operating / internal totals for the period.
 * The operating toggle is ignored here so the Overview can show the
 * non-operating block (dimmed) instead of silently dropping it; the
 * earned and living figures are identical either way.
 */
export async function getFlowSummary(f: Filters): Promise<FlowSummary> {
  const db = getDb();
  const rows = await db
    .select({
      flowType: categories.flowType,
      credits: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      debits: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions({ ...f, operatingOnly: false, flowType: undefined }))
    .groupBy(categories.flowType);
  // Reuse the pure aggregator so SQL and unit-tested semantics cannot drift:
  // expand each flow's credit/debit sums back into synthetic rows.
  const expanded = rows.flatMap((r) => [
    ...(Number(r.credits) > 0 ? [{ flowType: r.flowType, isDebit: false, amountCents: Number(r.credits) }] : []),
    ...(Number(r.debits) > 0 ? [{ flowType: r.flowType, isDebit: true, amountCents: Number(r.debits) }] : []),
  ]);
  const summary = summarizeFlows(expanded);
  summary.transactionCount = rows.reduce((sum, r) => sum + r.n, 0);
  summary.earned.count = rows.find((r) => r.flowType === "earned_income")?.n ?? 0;
  summary.living.count = rows.find((r) => r.flowType === "living_expense")?.n ?? 0;
  summary.mortgage.count = rows.find((r) => r.flowType === "mortgage")?.n ?? 0;
  summary.nonOperating.count = rows.find((r) => r.flowType === "non_operating")?.n ?? 0;
  summary.internal.count = rows.find((r) => r.flowType === "internal")?.n ?? 0;
  return summary;
}

/** Chart series point (see chart-series.ts); `month` is the bucket key. */
export type MonthlyPoint = FlowSeriesPoint;

const flowSums = {
  earnedCredits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'earned_income' AND NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  earnedDebits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'earned_income' AND ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  livingCredits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'living_expense' AND NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  livingDebits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'living_expense' AND ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  mortgageCredits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'mortgage' AND NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  mortgageDebits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'mortgage' AND ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  nonOpCredits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'non_operating' AND NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
  nonOpDebits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'non_operating' AND ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
};

function toBucketRow(bucket: string, r: Record<string, unknown>): FlowBucketRow {
  return {
    bucket,
    earnedCents: Number(r.earnedCredits) - Number(r.earnedDebits),
    livingCents: Number(r.livingDebits) - Number(r.livingCredits),
    mortgageCents: Number(r.mortgageDebits) - Number(r.mortgageCredits),
    nonOperatingNetCents: Number(r.nonOpCredits) - Number(r.nonOpDebits),
  };
}

/** SQL bucket expression matching chart-series bucketKey(). */
function bucketExpr(granularity: ChartGranularity) {
  if (granularity === "year") return sql<string>`to_char(${transactions.date}, 'YYYY')`;
  if (granularity === "week") return sql<string>`to_char(date_trunc('week', ${transactions.date}), 'YYYY-MM-DD')`;
  return sql<string>`to_char(${transactions.date}, 'YYYY-MM')`;
}

/** Min/max transaction dates under the filters (account respected). */
export async function getDateRange(f: Filters): Promise<{ minDate: string | null; maxDate: string | null }> {
  const db = getDb();
  const rows = await db
    .select({
      minDate: sql<string | null>`MIN(${transactions.date})::text`,
      maxDate: sql<string | null>`MAX(${transactions.date})::text`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions({ ...f, operatingOnly: false, flowType: undefined }));
  return { minDate: rows[0]?.minDate ?? null, maxDate: rows[0]?.maxDate ?? null };
}

/**
 * Flow series at the given granularity, gap-filled across [from, to] so
 * line charts have a continuous axis. The operating toggle only hides the
 * non-operating series in the UI, so aggregate the full picture.
 */
export async function getFlowSeries(
  f: Filters,
  granularity: ChartGranularity,
  from: string,
  to: string,
): Promise<FlowSeriesPoint[]> {
  const db = getDb();
  const bucket = bucketExpr(granularity);
  const rows = await db
    .select({ bucket, ...flowSums })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions({ ...f, operatingOnly: false, flowType: undefined }))
    .groupBy(bucket)
    .orderBy(bucket);
  return fillFlowSeries(
    rows.map((r) => toBucketRow(r.bucket, r)),
    from,
    to,
    granularity,
  );
}

export async function getMonthlySeries(f: Filters): Promise<MonthlyPoint[]> {
  const range = await getDateRange(f);
  const from = f.from ?? range.minDate;
  const to = f.to ?? range.maxDate;
  if (!from || !to) return [];
  return getFlowSeries(f, "month", from, to);
}

export interface CategoryTotal {
  categoryId: string;
  categoryName: string;
  flowType: FlowType;
  creditsCents: number;
  debitsCents: number;
  /** Net in the flow's natural direction (living: debits − credits). */
  netCents: number;
  /** Legacy aliases. */
  spendCents: number;
  incomeCents: number;
  count: number;
}

export async function getCategoryTotals(f: Filters): Promise<CategoryTotal[]> {
  const db = getDb();
  const rows = await db
    .select({
      categoryId: categories.id,
      categoryName: categories.name,
      flowType: categories.flowType,
      credits: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      debits: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f))
    .groupBy(categories.id, categories.name, categories.flowType)
    .orderBy(
      desc(
        sql`ABS(COALESCE(SUM(CASE WHEN ${transactions.isDebit} THEN -${transactions.amountCents} ELSE ${transactions.amountCents} END),0))`,
      ),
    );
  return rows.map((r) => {
    const credits = Number(r.credits);
    const debits = Number(r.debits);
    return {
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      flowType: r.flowType,
      creditsCents: credits,
      debitsCents: debits,
      netCents: categoryNetCents(r.flowType, credits, debits),
      spendCents: debits,
      incomeCents: credits,
      count: r.n,
    };
  });
}

export async function getCategorySeries(
  f: Filters,
  categoryId: string,
  granularity: ChartGranularity,
  from: string,
  to: string,
): Promise<FlowSeriesPoint[]> {
  const db = getDb();
  const conds = conditions(f);
  const bucket = bucketExpr(granularity);
  const rows = await db
    .select({ bucket, ...flowSums })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conds ? and(conds, eq(transactions.categoryId, categoryId)) : eq(transactions.categoryId, categoryId))
    .groupBy(bucket)
    .orderBy(bucket);
  return fillFlowSeries(
    rows.map((r) => toBucketRow(r.bucket, r)),
    from,
    to,
    granularity,
  );
}

export async function getCategoryMonthly(f: Filters, categoryId: string): Promise<MonthlyPoint[]> {
  const range = await getDateRange(f);
  const from = f.from ?? range.minDate;
  const to = f.to ?? range.maxDate;
  if (!from || !to) return [];
  return getCategorySeries(f, categoryId, "month", from, to);
}

export interface MerchantTotal {
  merchant: string;
  spendCents: number;
  incomeCents: number;
  count: number;
}

export async function getMerchantLeaderboard(f: Filters, limit = 25): Promise<MerchantTotal[]> {
  const db = getDb();
  const rows = await db
    .select({
      merchant: transactions.merchant,
      spend: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND ${categories.flowType} <> 'internal' THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.flowType} <> 'internal' THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f))
    .groupBy(transactions.merchant)
    .orderBy(desc(sql`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND ${categories.flowType} <> 'internal' THEN ${transactions.amountCents} ELSE 0 END),0)`))
    .limit(limit);
  return rows.map((r) => ({
    merchant: r.merchant,
    spendCents: Number(r.spend),
    incomeCents: Number(r.income),
    count: r.n,
  }));
}

export async function getLatestBalances() {
  const db = getDb();
  const accts = await listAccounts();
  // Per-account queries are independent: run them concurrently instead of
  // one account (and one query) at a time.
  return Promise.all(
    accts.map(async (acct) => {
      const [latest, coverage] = await Promise.all([
        db
          .select({ date: transactions.date, balanceCents: transactions.balanceCents })
          .from(transactions)
          .where(eq(transactions.accountId, acct.id))
          .orderBy(desc(transactions.date), desc(transactions.createdAt))
          .limit(1),
        db
          .select({
            minDate: sql<string | null>`MIN(${transactions.date})::text`,
            maxDate: sql<string | null>`MAX(${transactions.date})::text`,
            n: count(),
          })
          .from(transactions)
          .where(eq(transactions.accountId, acct.id)),
      ]);
      return {
        account: acct,
        latestDate: latest[0]?.date ?? null,
        latestBalanceCents: latest[0]?.balanceCents ?? null,
        minDate: coverage[0]?.minDate ?? null,
        maxDate: coverage[0]?.maxDate ?? null,
        count: coverage[0]?.n ?? 0,
      };
    }),
  );
}

export interface YearMatrixRow {
  year: string;
  accountSlug: string;
  earnedCents: number;
  livingCents: number;
  mortgageCents: number;
  nonOperatingNetCents: number;
  /** earned − living − mortgage + non-operating net (excludes internal) */
  netCents: number;
  count: number;
}

export async function getYearMatrix(): Promise<YearMatrixRow[]> {
  const db = getDb();
  const rows = await db
    .select({
      year: sql<string>`to_char(${transactions.date}, 'YYYY')`,
      accountSlug: accounts.slug,
      ...flowSums,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .groupBy(sql`to_char(${transactions.date}, 'YYYY')`, accounts.slug)
    .orderBy(sql`to_char(${transactions.date}, 'YYYY')`, accounts.slug);
  return rows.map((r) => {
    const p = toBucketRow(r.year, r);
    return {
      year: r.year,
      accountSlug: r.accountSlug,
      earnedCents: p.earnedCents,
      livingCents: p.livingCents,
      mortgageCents: p.mortgageCents,
      nonOperatingNetCents: p.nonOperatingNetCents,
      netCents: p.earnedCents - p.livingCents - p.mortgageCents + p.nonOperatingNetCents,
      count: r.n,
    };
  });
}

export async function getPeriodBalances(from: string, to: string) {
  const db = getDb();
  const accts = await listAccounts();
  return Promise.all(
    accts.map(async (acct) => {
      const [start, end] = await Promise.all([
        db
          .select({ balanceCents: transactions.balanceCents, date: transactions.date })
          .from(transactions)
          .where(and(eq(transactions.accountId, acct.id), lte(transactions.date, from)))
          .orderBy(desc(transactions.date), desc(transactions.createdAt))
          .limit(1),
        db
          .select({ balanceCents: transactions.balanceCents, date: transactions.date })
          .from(transactions)
          .where(and(eq(transactions.accountId, acct.id), lte(transactions.date, to)))
          .orderBy(desc(transactions.date), desc(transactions.createdAt))
          .limit(1),
      ]);
      return {
        account: acct,
        startBalanceCents: start[0]?.balanceCents ?? null,
        endBalanceCents: end[0]?.balanceCents ?? null,
      };
    }),
  );
}

// Reference data is fetched by several loaders within one request; cache()
// dedupes those calls per request (never across requests, so edits and
// imports are always reflected on the next navigation).
export const listCategories = cache(async () => {
  const db = getDb();
  return db.select().from(categories).orderBy(asc(categories.name));
});

export const listAccounts = cache(async () => {
  const db = getDb();
  return db.select().from(accounts).orderBy(asc(accounts.name));
});

export async function listMerchantRules() {
  const db = getDb();
  return db
    .select({
      id: merchantRules.id,
      merchantKey: merchantRules.merchantKey,
      source: merchantRules.source,
      accountSlug: accounts.slug,
      accountName: accounts.name,
      categoryName: categories.name,
      categoryId: categories.id,
    })
    .from(merchantRules)
    .innerJoin(accounts, eq(merchantRules.accountId, accounts.id))
    .innerJoin(categories, eq(merchantRules.categoryId, categories.id))
    .orderBy(asc(accounts.name), asc(merchantRules.merchantKey));
}

export interface TransactionFilters extends Filters {
  search?: string;
  categoryId?: string;
  merchant?: string;
  type?: "debit" | "credit";
  editedOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export async function listTransactions(f: TransactionFilters) {
  const db = getDb();
  const page = Math.max(1, f.page ?? 1);
  const pageSize = f.pageSize ?? 50;
  const conds = [];
  const base = conditions(f);
  if (base) conds.push(base);
  if (f.categoryId) conds.push(eq(transactions.categoryId, f.categoryId));
  if (f.merchant) conds.push(eq(transactions.merchant, f.merchant));
  if (f.type === "debit") conds.push(eq(transactions.isDebit, true));
  if (f.type === "credit") conds.push(eq(transactions.isDebit, false));
  if (f.editedOnly) {
    conds.push(sql`(${transactions.hasSingleOverride} OR ${transactions.categoryId} <> ${transactions.originalCategoryId})`);
  }
  if (f.search) {
    const pattern = `%${f.search}%`;
    conds.push(sql`(${ilike(transactions.description, pattern)} OR ${ilike(transactions.merchant, pattern)})`);
  }
  const where = conds.length ? and(...conds) : undefined;

  // Rows, total count and category names are independent: fetch concurrently.
  const [rows, allCats, totalRows] = await Promise.all([
    db
      .select({
        id: transactions.id,
        sourceHash: transactions.sourceHash,
        date: transactions.date,
        description: transactions.description,
        merchant: transactions.merchant,
        amountCents: transactions.amountCents,
        isDebit: transactions.isDebit,
        balanceCents: transactions.balanceCents,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        flowType: categories.flowType,
        originalCategoryId: transactions.originalCategoryId,
        hasSingleOverride: transactions.hasSingleOverride,
        isInternal: transactions.isInternal,
        accountSlug: accounts.slug,
        accountName: accounts.name,
        accountId: transactions.accountId,
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(where)
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    listCategories(),
    db
      .select({ n: count() })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(where),
  ]);

  // Resolve original category names.
  const catName = new Map(allCats.map((c) => [c.id, c.name]));

  // Balance after each transaction, per account timeline (full history,
  // independent of the current filters).
  const balances = await getBalancesAfter([...new Set(rows.map((r) => r.accountId))]);

  return {
    rows: rows.map((r) => ({
      ...r,
      originalCategoryName: catName.get(r.originalCategoryId) ?? "Unknown",
      balanceAfterCents: balances.get(r.id)?.balanceAfterCents ?? null,
      balanceSource: balances.get(r.id)?.source ?? null,
    })),
    total: totalRows[0]?.n ?? 0,
    page,
    pageSize,
  };
}

/**
 * Balance-after for every transaction of the given accounts, computed
 * over each account's full timeline (date, createdAt, id ascending —
 * the Accounts ledger ordering). One query for all accounts involved;
 * at this scale (tens of thousands of rows) computing in JS with the
 * pure segment-anchoring function is simpler and safer than a window
 * function with anchor adjustment.
 */
export async function getBalancesAfter(
  accountIds: string[],
): Promise<Map<string, RunningBalanceResult>> {
  const result = new Map<string, RunningBalanceResult>();
  if (accountIds.length === 0) return result;
  const db = getDb();
  const [rows, accts] = await Promise.all([
    db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        amountCents: transactions.amountCents,
        isDebit: transactions.isDebit,
        balanceCents: transactions.balanceCents,
      })
      .from(transactions)
      .where(inArray(transactions.accountId, accountIds))
      .orderBy(asc(transactions.date), asc(transactions.createdAt), asc(transactions.id)),
    db
      .select({ id: accounts.id, kind: accounts.kind })
      .from(accounts)
      .where(inArray(accounts.id, accountIds)),
  ]);
  const kindById = new Map(accts.map((a) => [a.id, a.kind]));

  const byAccount = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byAccount.get(row.accountId) ?? [];
    list.push(row);
    byAccount.set(row.accountId, list);
  }
  for (const [accountId, list] of byAccount) {
    const { byId } = computeRunningBalances(list, debitSignForKind(kindById.get(accountId) ?? ""));
    for (const [id, value] of byId) result.set(id, value);
  }
  return result;
}

export { INTERNAL_CATEGORY };
