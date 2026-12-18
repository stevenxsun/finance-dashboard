-- Pattern merchant rules: merchant_rules gains is_pattern so a rule can
-- key on the pattern key (reference numbers, store numbers and dates
-- stripped; see src/lib/merchant-pattern.ts) and cover every variant of
-- a merchant. Exact rules keep precedence at match time. Existing rows
-- become exact rules (is_pattern = false); the unique index widens to
-- (account_id, merchant_key, is_pattern) so an exact and a pattern rule
-- may share a key. Idempotent: safe to re-run.
ALTER TABLE "merchant_rules" ADD COLUMN IF NOT EXISTS "is_pattern" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
DROP INDEX IF EXISTS "merchant_rules_account_key_uidx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_rules_account_key_pattern_uidx"
  ON "merchant_rules" ("account_id", "merchant_key", "is_pattern");
