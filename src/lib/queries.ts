import { cache } from "react";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, sql } from "drizzle-orm";
import {
  computeRunningBalances,
  debitSignForKind,
  type RunningBalanceResult,
} from "./running-balance";
import {
  assignStatementSequence,
  compareDisplayOrder,
  compareStatementSequence,
  type SortDirection,
} from "./statement-order";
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
  internalDebits: sql<number>`COALESCE(SUM(CASE WHEN ${categories.flowType} = 'internal' AND ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
};

function toBucketRow(bucket: string, r: Record<string, unknown>): FlowBucketRow {
  return {
    bucket,
    earnedCents: Number(r.earnedCredits) - Number(r.earnedDebits),
    livingCents: Number(r.livingDebits) - Number(r.livingCredits),
    mortgageCents: Number(r.mortgageDebits) - Number(r.mortgageCredits),
    cardCents: Number(r.internalDebits),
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
  const accts = await listAccounts();
  const timelines = await getAccountTimelines(accts.map((a) => a.id));
  return accts.map((acct) => {
    const ordered = timelines.orderedByAccount.get(acct.id) ?? [];
    // Statement order can interleave nearby transaction dates, so the
    // statement-latest row (whose balance is the current balance) is
    // not necessarily the max-date row; compute date bounds directly.
    const latest = ordered[ordered.length - 1];
    let minDate: string | null = null;
    let maxDate: string | null = null;
    for (const row of ordered) {
      if (minDate === null || row.date < minDate) minDate = row.date;
      if (maxDate === null || row.date > maxDate) maxDate = row.date;
    }
    return {
      account: acct,
      latestDate: latest?.date ?? null,
      latestBalanceCents: latest ? (timelines.balances.get(latest.id)?.balanceAfterCents ?? null) : null,
      minDate,
      maxDate,
      count: ordered.length,
    };
  });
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
  const accts = await listAccounts();
  const timelines = await getAccountTimelines(accts.map((a) => a.id));
  return accts.map((acct) => {
    const ordered = timelines.orderedByAccount.get(acct.id) ?? [];
    // The closing row for a bound is the last row in statement order
    // dated on or before it. Statement order interleaves nearby
    // transaction dates, so scan the whole timeline rather than
    // stopping at the first later-dated row.
    const lastOnOrBefore = (bound: string) => {
      let found: (typeof ordered)[number] | undefined;
      for (const row of ordered) {
        if (row.date <= bound) found = row;
      }
      return found ? (timelines.balances.get(found.id)?.balanceAfterCents ?? null) : null;
    };
    // Period start means the balance entering the period: the closing
    // balance of the day before `from`. Before an account's first known
    // transaction that is its opening balance (first balance minus the
    // first transaction's signed amount).
    const dayBefore = new Date(`${from}T00:00:00Z`);
    dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
    const startBound = dayBefore.toISOString().slice(0, 10);
    let startBalanceCents = lastOnOrBefore(startBound);
    if (startBalanceCents === null && ordered.length > 0) {
      const first = ordered[0];
      const firstBalance = timelines.balances.get(first.id)?.balanceAfterCents ?? null;
      if (firstBalance !== null) {
        const sign = acct.kind === "credit-card" ? 1 : -1;
        const signed = first.isDebit ? sign * first.amountCents : -sign * first.amountCents;
        startBalanceCents = firstBalance - signed;
      }
    }
    // Gross activity in the period, by transaction date (the same
    // convention as every other period aggregate in the app).
    let creditsCents = 0;
    let debitsCents = 0;
    let activityCount = 0;
    for (const row of ordered) {
      if (row.date < from || row.date > to) continue;
      activityCount += 1;
      if (row.isDebit) debitsCents += row.amountCents;
      else creditsCents += row.amountCents;
    }
    return {
      account: acct,
      startBalanceCents,
      endBalanceCents: lastOnOrBefore(to),
      creditsCents,
      debitsCents,
      activityCount,
    };
  });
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
      isPattern: merchantRules.isPattern,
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
  /** Display direction; "desc" (newest first) is the default. */
  sortDirection?: SortDirection;
}

export async function listTransactions(f: TransactionFilters) {
  const db = getDb();
  const page = Math.max(1, f.page ?? 1);
  const pageSize = f.pageSize ?? 50;
  const sortDirection: SortDirection = f.sortDirection ?? "desc";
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

  // Statement order is derived from each account's FULL timeline (the
  // balance chain needs the previous row), so ordering happens in JS:
  // fetch the matching rows' ordering fields, sort by statement
  // sequence, slice the page, then fetch full details for that page.
  const [matches, allCats, accts] = await Promise.all([
    db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        date: transactions.date,
      })
      .from(transactions)
      .innerJoin(categories, eq(transactions.categoryId, categories.id))
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(where),
    listCategories(),
    listAccounts(),
  ]);

  const timelines = await getAccountTimelines([...new Set(matches.map((m) => m.accountId))]);
  const accountKeyById = new Map(accts.map((a) => [a.id, a.name]));
  // A single-account result set displays in pure statement order:
  // statement sequence interleaves nearby transaction dates (posting
  // order), and a date-first sort would tear the balance chain.
  // Multiple accounts interleave by (date, account, sequence).
  const singleAccount = new Set(matches.map((m) => m.accountId)).size <= 1;
  const decorated = matches.map((m) => ({
    match: m,
    key: {
      date: m.date,
      accountKey: accountKeyById.get(m.accountId) ?? "",
      sequence: timelines.sequenceById.get(m.id) ?? 0,
    },
  }));
  decorated.sort((a, b) =>
    singleAccount
      ? compareStatementSequence(a.key, b.key)
      : compareDisplayOrder(a.key, b.key),
  );
  const sorted = decorated.map((d) => d.match);
  if (sortDirection === "desc") sorted.reverse();

  const pageIds = sorted.slice((page - 1) * pageSize, page * pageSize).map((m) => m.id);
  const detailRows = pageIds.length
    ? await db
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
        .where(inArray(transactions.id, pageIds))
    : [];
  const detailById = new Map(detailRows.map((r) => [r.id, r]));
  const rows = pageIds.flatMap((id) => {
    const r = detailById.get(id);
    return r ? [r] : [];
  });

  // Resolve original category names.
  const catName = new Map(allCats.map((c) => [c.id, c.name]));

  return {
    rows: rows.map((r) => ({
      ...r,
      originalCategoryName: catName.get(r.originalCategoryId) ?? "Unknown",
      balanceAfterCents: timelines.balances.get(r.id)?.balanceAfterCents ?? null,
      balanceSource: timelines.balances.get(r.id)?.source ?? null,
    })),
    total: matches.length,
    page,
    pageSize,
  };
}

export interface AccountTimelines {
  /** Per-account statement sequence (0-based ascending), keyed by transaction id. */
  sequenceById: Map<string, number>;
  /** Balance-after per transaction id, computed in statement order. */
  balances: Map<string, RunningBalanceResult>;
  /** Each account's rows in ascending statement order. */
  orderedByAccount: Map<string, TimelineRow[]>;
}

interface TimelineRow {
  id: string;
  accountId: string;
  date: string;
  amountCents: number;
  isDebit: boolean;
  balanceCents: number | null;
  createdAt: Date;
}

/**
 * Statement sequences and balance-after values for every transaction
 * of the given accounts, derived from each account's full timeline:
 * rows are put in true statement order (see statement-order.ts), then
 * running balances are computed along that order so computed values
 * follow the statement too. One lightweight query for all accounts
 * involved; at this scale (tens of thousands of rows) computing in
 * JS with the pure functions is simpler and safer than window
 * functions with anchor adjustment.
 */
export async function getAccountTimelines(accountIds: string[]): Promise<AccountTimelines> {
  const sequenceById = new Map<string, number>();
  const balances = new Map<string, RunningBalanceResult>();
  const orderedByAccount = new Map<string, TimelineRow[]>();
  if (accountIds.length === 0) return { sequenceById, balances, orderedByAccount };
  const db = getDb();
  const [rows, accts] = await Promise.all([
    db
      .select({
        id: transactions.id,
        accountId: transactions.accountId,
        date: transactions.date,
        amountCents: transactions.amountCents,
        isDebit: transactions.isDebit,
        balanceCents: transactions.balanceCents,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .where(inArray(transactions.accountId, accountIds)),
    db
      .select({ id: accounts.id, kind: accounts.kind })
      .from(accounts)
      .where(inArray(accounts.id, accountIds)),
  ]);
  const kindById = new Map(accts.map((a) => [a.id, a.kind]));

  const byAccount = new Map<string, TimelineRow[]>();
  for (const row of rows) {
    const list = byAccount.get(row.accountId) ?? [];
    list.push(row);
    byAccount.set(row.accountId, list);
  }
  for (const [accountId, list] of byAccount) {
    const debitSign = debitSignForKind(kindById.get(accountId) ?? "");
    const { ordered, sequenceById: seq } = assignStatementSequence(list, debitSign);
    orderedByAccount.set(accountId, ordered);
    for (const [id, index] of seq) sequenceById.set(id, index);
    const { byId } = computeRunningBalances(ordered, debitSign);
    for (const [id, value] of byId) balances.set(id, value);
  }
  return { sequenceById, balances, orderedByAccount };
}

export { INTERNAL_CATEGORY };
