import { describe, expect, it } from "vitest";
import { isSetupEligible, resolveEffectiveHash, validateNewPassword } from "@/lib/credentials";

describe("resolveEffectiveHash", () => {
  it("prefers the DB hash over the env hash", () => {
    expect(resolveEffectiveHash("db-hash", "env-hash")).toBe("db-hash");
  });

  it("falls back to the env hash when there is no DB row", () => {
    expect(resolveEffectiveHash(null, "env-hash")).toBe("env-hash");
    expect(resolveEffectiveHash(undefined, "env-hash")).toBe("env-hash");
  });

  it("uses the DB hash when no env hash is set", () => {
    expect(resolveEffectiveHash("db-hash", undefined)).toBe("db-hash");
  });

  it("returns null when neither exists", () => {
    expect(resolveEffectiveHash(null, undefined)).toBeNull();
    expect(resolveEffectiveHash(undefined, undefined)).toBeNull();
    expect(resolveEffectiveHash(null, "")).toBeNull();
  });
});

describe("isSetupEligible", () => {
  it("is eligible with a configured DB and no password set", () => {
    expect(isSetupEligible({ databaseConfigured: true, dbError: false, effectiveHash: null })).toBe(true);
  });

  it("is not eligible once a password exists (DB or env)", () => {
    expect(isSetupEligible({ databaseConfigured: true, dbError: false, effectiveHash: "db-hash" })).toBe(false);
    expect(
      isSetupEligible({
        databaseConfigured: true,
        dbError: false,
        effectiveHash: resolveEffectiveHash(null, "env-hash"),
      }),
    ).toBe(false);
  });

  it("is not eligible without a configured database", () => {
    expect(isSetupEligible({ databaseConfigured: false, dbError: false, effectiveHash: null })).toBe(false);
  });

  it("is not eligible when the DB lookup failed (e.g. migration not applied)", () => {
    expect(isSetupEligible({ databaseConfigured: true, dbError: true, effectiveHash: null })).toBe(false);
  });
});

describe("validateNewPassword", () => {
  it("accepts a matching password of 12+ characters", () => {
    expect(validateNewPassword("correct horse battery", "correct horse battery")).toEqual({ ok: true });
    expect(validateNewPassword("123456789012", "123456789012")).toEqual({ ok: true });
  });

  it("rejects passwords shorter than 12 characters", () => {
    const result = validateNewPassword("short", "short");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/at least 12/);
    expect(validateNewPassword("12345678901", "12345678901").ok).toBe(false);
  });

  it("rejects mismatched confirmation", () => {
    const result = validateNewPassword("correct horse battery", "correct horse batterx");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/do not match/);
  });

  it("rejects overly long passwords", () => {
    const long = "x".repeat(501);
    expect(validateNewPassword(long, long).ok).toBe(false);
  });
});
