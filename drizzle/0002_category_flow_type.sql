-- Category flow types: earned_income | living_expense | non_operating | internal.
-- Idempotent: safe to re-run. Backfill mirrors defaultFlowTypeForCategoryName
-- in src/lib/flow-types.ts and only touches rows still at the default, so a
-- re-run does not clobber flow types changed manually in Settings (except a
-- manual change back to living_expense on a pattern-matched name).
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "flow_type" text DEFAULT 'living_expense' NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'categories_flow_type_check') THEN
    ALTER TABLE "categories" ADD CONSTRAINT "categories_flow_type_check"
      CHECK ("flow_type" IN ('earned_income', 'living_expense', 'non_operating', 'internal'));
  END IF;
END $$;
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'internal'
WHERE "flow_type" = 'living_expense' AND "name" = 'Card Repayment (Internal)';
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'non_operating'
WHERE "flow_type" = 'living_expense' AND "name" IN (
  'International Inflows',
  'Internal & Loan Drawdowns',
  'Deposits & Transfers In',
  'Capital & Family Transfers'
);
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'earned_income'
WHERE "flow_type" = 'living_expense'
  AND "name" ~* 'salary|wages|payroll|income|interest|dividend|tax refund|govt|government|pension|benefit';
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'non_operating'
WHERE "flow_type" = 'living_expense'
  AND "name" ~* 'transfer|investment|loan|drawdown|capital|family|superannuation|\ysuper\y|mortgage|deposit';
