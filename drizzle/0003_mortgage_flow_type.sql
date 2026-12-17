-- Mortgage as its own flow type: earned_income | living_expense | mortgage
-- | non_operating | internal. Idempotent: safe to re-run. Widens the
-- categories_flow_type_check constraint and moves mortgage/loan-payment
-- categories out of non_operating (mirrors defaultFlowTypeForCategoryName
-- in src/lib/flow-types.ts). Only rows still at non_operating are touched,
-- so a flow type changed manually in Settings to anything else is kept.
ALTER TABLE "categories" DROP CONSTRAINT IF EXISTS "categories_flow_type_check";
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_flow_type_check"
  CHECK ("flow_type" IN ('earned_income', 'living_expense', 'mortgage', 'non_operating', 'internal'));
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'mortgage'
WHERE "flow_type" = 'non_operating' AND "name" = 'Mortgage & Loan Payments';
--> statement-breakpoint
UPDATE "categories" SET "flow_type" = 'mortgage'
WHERE "flow_type" = 'non_operating'
  AND "name" ~* 'mortgage|home loan|loan payment'
  AND "name" NOT IN ('Internal & Loan Drawdowns');
