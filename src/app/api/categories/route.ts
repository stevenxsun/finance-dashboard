import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { categories } from "@/lib/db/schema";
import { getOrCreateCategory } from "@/lib/edits";
import { INTERNAL_CATEGORY, REFUNDS_CATEGORY } from "@/lib/holistic";

const createSchema = z.object({ name: z.string().min(1).max(200) });
const renameSchema = z.object({ id: z.string().uuid(), name: z.string().min(1).max(200) });

export async function POST(request: NextRequest) {
  try {
    const parsed = createSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Category name is required" }, { status: 400 });
    return NextResponse.json(await getOrCreateCategory(parsed.data.name));
  } catch (error) {
    return apiError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const parsed = renameSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid rename request" }, { status: 400 });
    const db = getDb();
    const rows = await db.select().from(categories).where(eq(categories.id, parsed.data.id)).limit(1);
    if (!rows[0]) return NextResponse.json({ error: "Category not found" }, { status: 404 });
    if (rows[0].name === INTERNAL_CATEGORY || rows[0].name === REFUNDS_CATEGORY) {
      return NextResponse.json(
        { error: `"${rows[0].name}" is a system category used by the holistic calculations and cannot be renamed.` },
        { status: 400 },
      );
    }
    const clash = await db.select().from(categories).where(eq(categories.name, parsed.data.name.trim())).limit(1);
    if (clash[0] && clash[0].id !== parsed.data.id) {
      return NextResponse.json({ error: "A category with that name already exists" }, { status: 409 });
    }
    await db.update(categories).set({ name: parsed.data.name.trim() }).where(eq(categories.id, parsed.data.id));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
