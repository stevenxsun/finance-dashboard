import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import { checkRateLimit, clearRateLimit } from "@/lib/auth";
import {
  getEffectivePasswordHash,
  hashPassword,
  setDbPasswordHash,
  validateNewPassword,
  verifyPassword,
} from "@/lib/credentials";
import { isDatabaseConfigured } from "@/lib/db/client";

const schema = z.object({
  currentPassword: z.string().min(1).max(500),
  newPassword: z.string().min(1).max(500),
  confirmPassword: z.string().min(1).max(500),
});

/**
 * Change the admin password. Authenticated only (middleware). Verifies the
 * current password against the effective hash, then stores the new hash in
 * the DB, where it takes precedence over ADMIN_PASSWORD_HASH. The existing
 * session cookie stays valid.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (!checkRateLimit(`change-password:${ip}`)) {
      return NextResponse.json({ error: "Too many attempts. Try again in 15 minutes." }, { status: 429 });
    }
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "Database not ready: DATABASE_URL is not set. See README.md." },
        { status: 503 },
      );
    }
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid password details" }, { status: 400 });
    const validation = validateNewPassword(parsed.data.newPassword, parsed.data.confirmPassword);
    if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
    if (!(await getEffectivePasswordHash())) {
      return NextResponse.json({ error: "No admin password is set yet. Complete first-run setup at /setup." }, { status: 409 });
    }
    if (!(await verifyPassword(parsed.data.currentPassword))) {
      return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
    }
    await setDbPasswordHash(await hashPassword(parsed.data.newPassword));
    clearRateLimit(`change-password:${ip}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
