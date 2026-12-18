import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { accounts, categories, categoryEdits, merchantRules, transactions } from "@/lib/db/schema";
import { getOrCreateCategory } from "@/lib/edits";
import { FLOW_TYPES } from "@/lib/flow-types";
import { merchantKey } from "@/lib/merchant";
import { matchesPatternScope } from "@/lib/merchant-pattern";

const schema = z.object({
  version: z.number(),
  // v1 files list plain names; v2 adds flow types.
  customCategories: z
    .array(z.union([z.string(), z.object({ name: z.string(), flowType: z.enum(FLOW_TYPES).optional() })]))
    .default([]),
  categoryFlowTypes: z.record(z.string(), z.enum(FLOW_TYPES)).default({}),
  merchantRules: z
    .array(
      z.object({
        accountSlug: z.string(),
        merchantKey: z.string(),
        // Absent in exports from before pattern rules existed.
        isPattern: z.boolean().optional().default(false),
        categoryName: z.string(),
      }),
    )
    .default([]),
  singleOverrides: z
    .array(z.object({ sourceHash: z.string(), categoryName: z.string() }))
    .default([]),
});

export async function POST(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid overrides file" }, { status: 400 });
    const db = getDb();
    const groupId = randomUUID();
    let rulesApplied = 0;
    let overridesApplied = 0;
    let overridesMissing = 0;

    for (const entry of parsed.data.customCategories) {
      if (typeof entry === "string") await getOrCreateCategory(entry);
      else await getOrCreateCategory(entry.name, entry.flowType);
    }
    // Restore manual flow-type choices (v2+). Applied to categories that
    // exist by name; is_internal is kept in sync for back-compat.
    for (const [name, flowType] of Object.entries(parsed.data.categoryFlowTypes)) {
      const cat = await getOrCreateCategory(name, flowType);
      await db.update(categories).set({ flowType }).where(eq(categories.id, cat.id));
      await db
        .update(transactions)
        .set({ isInternal: flowType === "internal" })
        .where(eq(transactions.categoryId, cat.id));
    }

    const acctRows = await db.select().from(accounts);
    const acctBySlug = new Map(acctRows.map((a) => [a.slug, a]));

    for (const rule of parsed.data.merchantRules) {
      const account = acctBySlug.get(rule.accountSlug);
      if (!account) continue;
      const category = await getOrCreateCategory(rule.categoryName);
      await db
        .insert(merchantRules)
        .values({
          accountId: account.id,
          merchantKey: rule.merchantKey,
          isPattern: rule.isPattern,
          categoryId: category.id,
          source: "import",
        })
        .onConflictDoUpdate({
          target: [merchantRules.accountId, merchantRules.merchantKey, merchantRules.isPattern],
          set: { categoryId: category.id, source: "import" },
        });
      const candidates = await db
        .select()
        .from(transactions)
        .where(eq(transactions.accountId, account.id));
      for (const tx of candidates) {
        const matches = rule.isPattern
          ? matchesPatternScope(tx.merchant, rule.merchantKey)
          : merchantKey(tx.merchant) === rule.merchantKey;
        if (!matches || tx.hasSingleOverride || tx.categoryId === category.id) continue;
        await db
          .update(transactions)
          .set({ categoryId: category.id, isInternal: category.flowType === "internal", updatedAt: new Date() })
          .where(eq(transactions.id, tx.id));
        await db.insert(categoryEdits).values({
          transactionId: tx.id,
          scope: "import",
          groupId,
          prevCategoryId: tx.categoryId,
          newCategoryId: category.id,
        });
        rulesApplied += 1;
      }
    }

    for (const override of parsed.data.singleOverrides) {
      const txRows = await db
        .select()
        .from(transactions)
        .where(eq(transactions.sourceHash, override.sourceHash))
        .limit(1);
      const tx = txRows[0];
      if (!tx) {
        overridesMissing += 1;
        continue;
      }
      const category = await getOrCreateCategory(override.categoryName);
      if (tx.categoryId === category.id && tx.hasSingleOverride) continue;
      await db
        .update(transactions)
        .set({
          categoryId: category.id,
          isInternal: category.flowType === "internal",
          hasSingleOverride: true,
          updatedAt: new Date(),
        })
        .where(eq(transactions.id, tx.id));
      await db.insert(categoryEdits).values({
        transactionId: tx.id,
        scope: "import",
        groupId,
        prevCategoryId: tx.categoryId,
        newCategoryId: category.id,
      });
      overridesApplied += 1;
    }

    return NextResponse.json({ rulesApplied, overridesApplied, overridesMissing });
  } catch (error) {
    return apiError(error);
  }
}
