import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { confirmImport, confirmRowSchema } from "@/lib/import-service";

const schema = z.object({
  // Any accounts-table slug; confirmImport verifies it exists in the DB.
  accountSlug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  filename: z.string().min(1).max(300),
  fileSha256: z.string().min(1).max(100),
  format: z.string().min(1).max(50),
  rows: z.array(confirmRowSchema).min(1).max(20000),
  warnings: z.array(z.string()).default([]),
});

export async function POST(request: NextRequest) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid import payload" }, { status: 400 });
    const result = await confirmImport(parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
