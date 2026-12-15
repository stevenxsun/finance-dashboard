import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { resetAllEdits } from "@/lib/edits";

const schema = z.object({ confirmation: z.literal("RESET") });

export async function POST(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Type RESET to confirm resetting all category edits.' }, { status: 400 });
    }
    return NextResponse.json(await resetAllEdits());
  } catch (error) {
    return apiError(error);
  }
}
