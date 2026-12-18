import { and, eq } from "drizzle-orm";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { accounts, categories, merchantRules, transactions } from "@/lib/db/schema";

export async function GET() {
  try {
    const db = getDb();
    const catRows = await db.select().from(categories);
    const catName = new Map(catRows.map((c) => [c.id, c.name]));
    const overrides = await db
      .select({
        sourceHash: transactions.sourceHash,
        categoryId: transactions.categoryId,
        originalCategoryId: transactions.originalCategoryId,
      })
      .from(transactions)
      .where(eq(transactions.hasSingleOverride, true));
    const rules = await db
      .select({
        accountSlug: accounts.slug,
        merchantKey: merchantRules.merchantKey,
        isPattern: merchantRules.isPattern,
        categoryId: merchantRules.categoryId,
        source: merchantRules.source,
      })
      .from(merchantRules)
      .innerJoin(accounts, eq(merchantRules.accountId, accounts.id))
      .where(and(eq(merchantRules.source, "manual")));
    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      customCategories: catRows.filter((c) => c.isCustom).map((c) => ({ name: c.name, flowType: c.flowType })),
      // Flow type for every category, so manual flow choices survive a restore.
      categoryFlowTypes: Object.fromEntries(catRows.map((c) => [c.name, c.flowType])),
      merchantRules: rules.map((r) => ({
        accountSlug: r.accountSlug,
        merchantKey: r.merchantKey,
        isPattern: r.isPattern,
        categoryName: catName.get(r.categoryId) ?? "",
      })),
      singleOverrides: overrides
        .filter((o) => o.categoryId !== o.originalCategoryId)
        .map((o) => ({ sourceHash: o.sourceHash, categoryName: catName.get(o.categoryId) ?? "" })),
    };
    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="category-overrides.json"',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
