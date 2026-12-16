import { NextResponse, type NextRequest } from "next/server";
import { apiError } from "@/lib/api-helpers";
import { fileSha256 } from "@/lib/hash";
import { buildPreview } from "@/lib/import-service";
import { parseCsvStatement } from "@/lib/parsers/csv";
import { parsePdfStatement } from "@/lib/parsers/pdf";
import { isAccountSlug } from "@/lib/account-options";
import type { AccountSlug } from "@/lib/parsers/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    const overrideRaw = form.get("account");
    const accountOverride: AccountSlug | undefined =
      typeof overrideRaw === "string" && isAccountSlug(overrideRaw) ? overrideRaw : undefined;

    const buffer = new Uint8Array(await file.arrayBuffer());
    const sha = fileSha256(buffer);
    const isPdf = file.name.toLowerCase().endsWith(".pdf") || file.type === "application/pdf";

    const parse = isPdf
      ? await parsePdfStatement(buffer, accountOverride)
      : parseCsvStatement(new TextDecoder().decode(buffer), accountOverride);
    const accountSlug = accountOverride ?? parse.detectedAccount;
    const preview = await buildPreview(parse, accountSlug);
    return NextResponse.json({ ...preview, filename: file.name, fileSha256: sha });
  } catch (error) {
    return apiError(error);
  }
}
