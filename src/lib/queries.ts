import { cache } from "react";
import { and, asc, count, desc, eq, gte, ilike, lte, sql } from "drizzle-orm";
import { getDb } from "./db/client";
import { accounts, categories, merchantRules, transactions } from "./db/schema";
import { INTERNAL_CATEGORY, OPERATING_EXCLUDED_CATEGORIES, REFUNDS_CATEGORY } from "./holistic";

export interface Filters {
  from?: string;
  to?: string;
  accountSlug?: string; // 'all' | 'offset' | 'credit-card'
  operatingOnly?: boolean;
}

function conditions(f: Filters) {
  const conds = [];
  if (f.from) conds.push(gte(transactions.date, f.from));
  if (f.to) conds.push(lte(transactions.date, f.to));
  if (f.accountSlug && f.accountSlug !== "all") conds.push(eq(accounts.slug, f.accountSlug));
  if (f.operatingOnly) {
    conds.push(
      sql`${categories.name} NOT IN (${sql.join(
        OPERATING_EXCLUDED_CATEGORIES.map((c) => sql`${c}`),
        sql`, `,
      )})`,
    );
  }
  return conds.length ? and(...conds) : undefined;
}

export interface Kpis {
  incomeCents: number;
  spendGrossCents: number;
  refundsCents: number;
  spendNetCents: number;
  netCents: number;
  ccSpendNetCents: number;
  excludedRepaymentsCents: number;
  transactionCount: number;
}

export async function getKpis(f: Filters): Promise<Kpis> {
  const db = getDb();
  const rows = await db
    .select({
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      spendGross: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      refunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      ccSpendGross: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${accounts.slug} = 'credit-card' THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      ccRefunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} AND ${accounts.slug} = 'credit-card' THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      repayments: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f));
  const r = rows[0];
  const income = Number(r.income);
  const spendGross = Number(r.spendGross);
  const refunds = Number(r.refunds);
  const spendNet = spendGross - refunds;
  return {
    incomeCents: income,
    spendGrossCents: spendGross,
    refundsCents: refunds,
    spendNetCents: spendNet,
    netCents: income - spendNet,
    ccSpendNetCents: Number(r.ccSpendGross) - Number(r.ccRefunds),
    excludedRepaymentsCents: Number(r.repayments),
    transactionCount: r.n,
  };
}

export interface MonthlyPoint {
  month: string;
  incomeCents: number;
  spendNetCents: number;
  netCents: number;
}

export async function getMonthlySeries(f: Filters): Promise<MonthlyPoint[]> {
  const db = getDb();
  const rows = await db
    .select({
      month: sql<string>`to_char(${transactions.date}, 'YYYY-MM')`,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      spendGross: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      refunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f))
    .groupBy(sql`to_char(${transactions.date}, 'YYYY-MM')`)
    .orderBy(sql`to_char(${transactions.date}, 'YYYY-MM')`);
  return rows.map((r) => {
    const spendNet = Number(r.spendGross) - Number(r.refunds);
    const income = Number(r.income);
    return { month: r.month, incomeCents: income, spendNetCents: spendNet, netCents: income - spendNet };
  });
}

export interface CategoryTotal {
  categoryId: string;
  categoryName: string;
  spendCents: number;
  incomeCents: number;
  refundCents: number;
  count: number;
}

export async function getCategoryTotals(f: Filters): Promise<CategoryTotal[]> {
  const db = getDb();
  const rows = await db
    .select({
      categoryId: categories.id,
      categoryName: categories.name,
      spend: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      refunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f))
    .groupBy(categories.id, categories.name)
    .orderBy(desc(sql`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)`));
  return rows.map((r) => ({
    categoryId: r.categoryId,
    categoryName: r.categoryName,
    spendCents: Number(r.spend),
    incomeCents: Number(r.income),
    refundCents: Number(r.refunds),
    count: r.n,
  }));
}

export async function getCategoryMonthly(f: Filters, categoryId: string): Promise<MonthlyPoint[]> {
  const db = getDb();
  const conds = conditions(f);
  const rows = await db
    .select({
      month: sql<string>`to_char(${transactions.date}, 'YYYY-MM')`,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      spendGross: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      refunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conds ? and(conds, eq(transactions.categoryId, categoryId)) : eq(transactions.categoryId, categoryId))
    .groupBy(sql`to_char(${transactions.date}, 'YYYY-MM')`)
    .orderBy(sql`to_char(${transactions.date}, 'YYYY-MM')`);
  return rows.map((r) => {
    const spendNet = Number(r.spendGross) - Number(r.refunds);
    const income = Number(r.income);
    return { month: r.month, incomeCents: income, spendNetCents: spendNet, netCents: income - spendNet };
  });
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
      spend: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(conditions(f))
    .groupBy(transactions.merchant)
    .orderBy(desc(sql`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)`))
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
  incomeCents: number;
  spendNetCents: number;
  netCents: number;
  count: number;
}

export async function getYearMatrix(): Promise<YearMatrixRow[]> {
  const db = getDb();
  const rows = await db
    .select({
      year: sql<string>`to_char(${transactions.date}, 'YYYY')`,
      accountSlug: accounts.slug,
      income: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND NOT ${transactions.isInternal} AND ${categories.name} <> ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      spendGross: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} AND NOT ${transactions.isInternal} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      refunds: sql<number>`COALESCE(SUM(CASE WHEN NOT ${transactions.isDebit} AND ${categories.name} = ${REFUNDS_CATEGORY} THEN ${transactions.amountCents} ELSE 0 END),0)::bigint`,
      n: count(),
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .groupBy(sql`to_char(${transactions.date}, 'YYYY')`, accounts.slug)
    .orderBy(sql`to_char(${transactions.date}, 'YYYY')`, accounts.slug);
  return rows.map((r) => {
    const spendNet = Number(r.spendGross) - Number(r.refunds);
    const income = Number(r.income);
    return {
      year: r.year,
      accountSlug: r.accountSlug,
      incomeCents: income,
      spendNetCents: spendNet,
      netCents: income - spendNet,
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

  return {
    rows: rows.map((r) => ({ ...r, originalCategoryName: catName.get(r.originalCategoryId) ?? "Unknown" })),
    total: totalRows[0]?.n ?? 0,
    page,
    pageSize,
  };
}

export { INTERNAL_CATEGORY };
