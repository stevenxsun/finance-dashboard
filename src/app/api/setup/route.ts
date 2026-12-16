import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-helpers";
import {
  SESSION_COOKIE,
  checkRateLimit,
  clearRateLimit,
  createSessionToken,
  sessionCookieOptions,
} from "@/lib/auth";
import {
  getCredentialState,
  hashPassword,
  isSetupEligible,
  resolveEffectiveHash,
  setDbPasswordHash,
  validateNewPassword,
} from "@/lib/credentials";
import { isDatabaseConfigured } from "@/lib/db/client";

const schema = z.object({
  password: z.string().min(1).max(500),
  confirmPassword: z.string().min(1).max(500),
});

/**
 * First-run setup: creates the admin password when none exists yet
 * (no DB row and no ADMIN_PASSWORD_HASH), then signs the admin in.
 * Refuses once a password exists.
 */
export async function POST(request: NextRequest) {
  try {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (!checkRateLimit(`setup:${ip}`)) {
      return NextResponse.json({ error: "Too many setup attempts. Try again in 15 minutes." }, { status: 429 });
    }
    if (!isDatabaseConfigured()) {
      return NextResponse.json(
        { error: "Database not ready: DATABASE_URL is not set. See README.md." },
        { status: 503 },
      );
    }
    const adminEmail = process.env.ADMIN_EMAIL;
    if (!adminEmail || !process.env.AUTH_SECRET) {
      return NextResponse.json(
        { error: "Setup is not configured yet. Set ADMIN_EMAIL and AUTH_SECRET (see README.md)." },
        { status: 503 },
      );
    }
    const state = await getCredentialState();
    if (state.dbError) {
      return NextResponse.json(
        { error: "Database not ready: could not read admin credentials. Apply the latest migration, then retry." },
        { status: 503 },
      );
    }
    const effectiveHash = resolveEffectiveHash(state.dbHash, process.env.ADMIN_PASSWORD_HASH);
    if (!isSetupEligible({ databaseConfigured: true, dbError: false, effectiveHash })) {
      return NextResponse.json(
        { error: "Setup is already complete. Sign in instead, or change the password in Settings." },
        { status: 409 },
      );
    }
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid setup details" }, { status: 400 });
    const validation = validateNewPassword(parsed.data.password, parsed.data.confirmPassword);
    if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });

    await setDbPasswordHash(await hashPassword(parsed.data.password));
    clearRateLimit(`setup:${ip}`);
    const token = await createSessionToken(adminEmail);
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return response;
  } catch (error) {
    return apiError(error);
  }
}
