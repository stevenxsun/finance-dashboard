import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { categories, categoryEdits, merchantRules, transactions } from "@/lib/db/schema";
import { getOrCreateCategory } from "@/lib/edits";
import { FLOW_TYPES } from "@/lib/flow-types";
import { INTERNAL_CATEGORY, REFUNDS_CATEGORY } from "@/lib/holistic";
import { directionConflictCount, validateCategoryDelete } from "@/lib/category-delete";

const flowTypeSchema = z.enum(FLOW_TYPES);
const createSchema = z.object({ name: z.string().min(1).max(200), flowType: flowTypeSchema.optional() });
const patchSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(200).optional(),
    flowType: flowTypeSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.flowType !== undefined, { message: "Nothing to update" });

export async function POST(request: NextRequest) {
  try {
    const parsed = createSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Category name is required" }, { status: 400 });
    return NextResponse.json(await getOrCreateCategory(parsed.data.name, parsed.data.flowType));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const parsed = patchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid category update" }, { status: 400 });
    const db = getDb();
    const rows = await db.select().from(categories).where(eq(categories.id, parsed.data.id)).limit(1);
    if (!rows[0]) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    const updates: { name?: string; flowType?: (typeof FLOW_TYPES)[number] } = {};
    if (parsed.data.name !== undefined) {
      if (rows[0].name === INTERNAL_CATEGORY || rows[0].name === REFUNDS_CATEGORY) {
        return NextResponse.json(
          { error: `"${rows[0].name}" is a system category and cannot be renamed (its flow type can still be changed).` },
          { status: 400 },
        );
      }
      const clash = await db.select().from(categories).where(eq(categories.name, parsed.data.name.trim())).limit(1);
      if (clash[0] && clash[0].id !== parsed.data.id) {
        return NextResponse.json({ error: "A category with that name already exists" }, { status: 409 });
      }
      updates.name = parsed.data.name.trim();
    }
    if (parsed.data.flowType !== undefined) updates.flowType = parsed.data.flowType;
    await db.update(categories).set(updates).where(eq(categories.id, parsed.data.id));
    // Keep transactions.is_internal in sync when a category's flow type
    // changes to or from internal (calculations read flow_type directly,
    // but exports/back-compat use the flag).
    if (parsed.data.flowType !== undefined) {
      await db
        .update(transactions)
        .set({ isInternal: parsed.data.flowType === "internal" })
        .where(eq(transactions.categoryId, parsed.data.id));
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}

const deleteSchema = z.object({ id: z.string().uuid(), reassignToId: z.string().uuid() });

/**
 * Delete a category, moving its transactions and merchant rules to the
 * chosen target category first. Historical edit references are repointed
 * to the target so the audit log survives. System categories are
 * protected. Direction conflicts created by the move are reported, not
 * blocked — the owner chose the target explicitly.
 */
export async function DELETE(request: NextRequest) {
  try {
    const parsed = deleteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid category delete" }, { status: 400 });
    const db = getDb();
    const [category] = await db.select().from(categories).where(eq(categories.id, parsed.data.id)).limit(1);
    if (!category) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    const [target] = await db.select().from(categories).where(eq(categories.id, parsed.data.reassignToId)).limit(1);
    if (!target) return NextResponse.json({ error: "Target category not found" }, { status: 404 });
    const invalid = validateCategoryDelete({
      categoryName: category.name,
      targetName: target.name,
      sameCategory: category.id === target.id,
    });
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });

    const moved = await db
      .update(transactions)
      .set({ categoryId: target.id, isInternal: target.flowType === "internal", updatedAt: new Date() })
      .where(eq(transactions.categoryId, category.id))
      .returning({ id: transactions.id, isDebit: transactions.isDebit });
    await db
      .update(transactions)
      .set({ originalCategoryId: target.id })
      .where(eq(transactions.originalCategoryId, category.id));
    const movedRules = await db
      .update(merchantRules)
      .set({ categoryId: target.id })
      .where(eq(merchantRules.categoryId, category.id))
      .returning({ id: merchantRules.id });
    await db.update(categoryEdits).set({ prevCategoryId: target.id }).where(eq(categoryEdits.prevCategoryId, category.id));
    await db.update(categoryEdits).set({ newCategoryId: target.id }).where(eq(categoryEdits.newCategoryId, category.id));
    await db.delete(categories).where(eq(categories.id, category.id));

    const debitCount = moved.filter((t) => t.isDebit).length;
    return NextResponse.json({
      ok: true,
      deleted: category.name,
      movedTransactions: moved.length,
      movedRules: movedRules.length,
      directionConflicts: directionConflictCount({
        targetName: target.name,
        targetFlowType: target.flowType,
        debitCount,
        creditCount: moved.length - debitCount,
      }),
    });
  } catch (error) {
    return apiError(error);
  }
}
