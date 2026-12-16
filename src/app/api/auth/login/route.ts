import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  SESSION_COOKIE,
  checkRateLimit,
  clearRateLimit,
  createSessionToken,
  sessionCookieOptions,
  verifyCredentials,
} from "@/lib/auth";
import { getEffectivePasswordHash } from "@/lib/credentials";

const schema = z.object({ email: z.string().email(), password: z.string().min(1).max(500) });

export async function POST(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!checkRateLimit(ip)) {
    return NextResponse.json({ error: "Too many login attempts. Try again in 15 minutes." }, { status: 429 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid login details" }, { status: 400 });
  if (!process.env.ADMIN_EMAIL || !process.env.AUTH_SECRET) {
    return NextResponse.json(
      { error: "Login is not configured yet. Set ADMIN_EMAIL and AUTH_SECRET (see README.md)." },
      { status: 503 },
    );
  }
  if (!(await getEffectivePasswordHash())) {
    return NextResponse.json(
      { error: "No admin password is set yet. Complete first-run setup at /setup." },
      { status: 503 },
    );
  }
  const ok = await verifyCredentials(parsed.data.email, parsed.data.password);
  if (!ok) return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
  clearRateLimit(ip);
  const token = await createSessionToken(parsed.data.email);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return response;
}
