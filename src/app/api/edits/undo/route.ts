import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api-helpers";
import { undoLastEdit } from "@/lib/edits";
import { parseQueueSort } from "@/lib/review-queue";
import { getReviewData } from "@/lib/review-queries";

/**
 * Undo the newest edit group. With ?review=1 (used by the review page),
 * the response also carries the refreshed merchant queue so the page can
 * update its totals in the same beat as the undo confirmation.
 */
export async function POST(request: NextRequest) {
  try {
    const result = await undoLastEdit();
    if (request.nextUrl.searchParams.get("review") === "1") {
      const sort = parseQueueSort(request.nextUrl.searchParams.get("sort") ?? undefined);
      const data = await getReviewData(sort);
      return NextResponse.json({
        ...result,
        remaining: data.totals.transactions,
        queue: { items: data.items, totals: data.totals, byAccount: data.byAccount },
      });
    }
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
