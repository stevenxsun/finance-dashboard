import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-helpers";
import { getUncategorisedCount } from "@/lib/review-queries";

/** Remaining uncategorised transactions, for the nav badge. */
export async function GET() {
  try {
    const count = await getUncategorisedCount();
    return NextResponse.json({ count });
  } catch (error) {
    return apiError(error);
  }
}
