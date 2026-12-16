import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { applyReviewMerchantEdit } from "@/lib/edits";
import { getUncategorisedCount } from "@/lib/review-queries";

const schema = z.object({
  merchantKey: z.string().min(1).max(500),
  categoryName: z.string().min(1).max(200),
});

/**
 * Review queue: apply a category to every uncategorised transaction of a
 * merchant (one edit group, merchant rules upserted per account).
 * Returns the remaining uncategorised count so the nav badge can update.
 */
export async function POST(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    const result = await applyReviewMerchantEdit({
      merchantKeyValue: parsed.data.merchantKey,
      categoryName: parsed.data.categoryName,
    });
    const remaining = await getUncategorisedCount();
    return NextResponse.json({ ...result, remaining });
  } catch (error) {
    return apiError(error);
  }
}
