import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { getDb } from "@/lib/db/client";
import { merchantRules } from "@/lib/db/schema";

const schema = z.object({ id: z.string().uuid() });

export async function DELETE(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Rule id is required" }, { status: 400 });
    const db = getDb();
    await db.delete(merchantRules).where(eq(merchantRules.id, parsed.data.id));
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
