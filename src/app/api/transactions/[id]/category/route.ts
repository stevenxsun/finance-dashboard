import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { applyCategoryEdit, revertTransaction } from "@/lib/edits";

const schema = z.object({
  categoryName: z.string().min(1).max(200).optional(),
  scope: z.enum(["single", "merchant"]).optional(),
  revert: z.boolean().optional(),
});

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    if (parsed.data.revert) {
      const result = await revertTransaction(id);
      return NextResponse.json(result);
    }
    if (!parsed.data.categoryName || !parsed.data.scope) {
      return NextResponse.json({ error: "categoryName and scope are required" }, { status: 400 });
    }
    const result = await applyCategoryEdit({
      transactionId: id,
      categoryName: parsed.data.categoryName,
      scope: parsed.data.scope,
    });
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
