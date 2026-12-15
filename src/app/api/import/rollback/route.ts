import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { rollbackBatch } from "@/lib/import-service";

const schema = z.object({ batchId: z.string().uuid() });

export async function POST(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "batchId is required" }, { status: 400 });
    return NextResponse.json(await rollbackBatch(parsed.data.batchId));
  } catch (error) {
    return apiError(error);
  }
}
