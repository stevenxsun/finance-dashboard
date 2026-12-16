import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { categories, transactions } from "@/lib/db/schema";
import { getOrCreateCategory } from "@/lib/edits";
import { FLOW_TYPES } from "@/lib/flow-types";
import { INTERNAL_CATEGORY, REFUNDS_CATEGORY } from "@/lib/holistic";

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
