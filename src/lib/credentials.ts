import bcrypt from "bcryptjs";
import { desc, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "./db/client";
import { adminCredentials } from "./db/schema";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 500;
const BCRYPT_COST = 12;
// Compared against when no hash exists, to keep timing uniform.
const DUMMY_HASH = "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv";

/**
 * Effective admin password hash: the DB row wins, then the
 * ADMIN_PASSWORD_HASH env var (break-glass fallback), else none.
 */
export function resolveEffectiveHash(
  dbHash: string | null | undefined,
  envHash: string | undefined,
): string | null {
  if (dbHash) return dbHash;
  if (envHash) return envHash;
  return null;
}

export interface CredentialState {
  dbHash: string | null;
  /** True when the DB lookup failed (e.g. migration 0001 not applied yet). */
  dbError: boolean;
}

/** First-run setup is available only with a reachable DB and no password set. */
export function isSetupEligible(state: {
  databaseConfigured: boolean;
  dbError: boolean;
  effectiveHash: string | null;
}): boolean {
  return state.databaseConfigured && !state.dbError && state.effectiveHash === null;
}

export type PasswordValidation = { ok: true } | { ok: false; error: string };

export function validateNewPassword(password: string, confirmPassword: string): PasswordValidation {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: "Password is too long." };
  }
  if (password !== confirmPassword) {
    return { ok: false, error: "Passwords do not match." };
  }
  return { ok: true };
}

export async function getCredentialState(): Promise<CredentialState> {
  if (!isDatabaseConfigured()) return { dbHash: null, dbError: false };
  try {
    const rows = await getDb()
      .select({ passwordHash: adminCredentials.passwordHash })
      .from(adminCredentials)
      .orderBy(desc(adminCredentials.updatedAt))
      .limit(1);
    return { dbHash: rows[0]?.passwordHash ?? null, dbError: false };
  } catch {
    // Missing table (migration not applied yet) or unreachable DB: callers
    // fall back to the env hash so existing logins keep working.
    return { dbHash: null, dbError: true };
  }
}

export async function getEffectivePasswordHash(): Promise<string | null> {
  const state = await getCredentialState();
  return resolveEffectiveHash(state.dbHash, process.env.ADMIN_PASSWORD_HASH);
}

/** Setup eligibility against live state (DB + env). */
export async function getSetupEligibility(): Promise<{ eligible: boolean; dbError: boolean }> {
  const databaseConfigured = isDatabaseConfigured();
  const state = await getCredentialState();
  const effectiveHash = resolveEffectiveHash(state.dbHash, process.env.ADMIN_PASSWORD_HASH);
  return {
    eligible: isSetupEligible({ databaseConfigured, dbError: state.dbError, effectiveHash }),
    dbError: state.dbError,
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

/** Verify a password against the effective hash (DB first, env fallback). */
export async function verifyPassword(password: string): Promise<boolean> {
  const effective = await getEffectivePasswordHash();
  if (!effective) {
    await bcrypt.compare(password, DUMMY_HASH);
    return false;
  }
  return bcrypt.compare(password, effective);
}

/**
 * Store a new password hash in the DB (single-row table in practice:
 * updates every existing row so reads stay consistent, else inserts).
 */
export async function setDbPasswordHash(passwordHash: string): Promise<void> {
  const db = getDb();
  const existing = await db.select({ id: adminCredentials.id }).from(adminCredentials).limit(1);
  if (existing.length === 0) {
    await db.insert(adminCredentials).values({ passwordHash });
    return;
  }
  await db
    .update(adminCredentials)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(adminCredentials.id, existing[0].id));
}
