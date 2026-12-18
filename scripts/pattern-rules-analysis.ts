/**
 * Pattern-rule consolidation analysis (read-only by default).
 *
 * Reports:
 *  - distinct exact merchant keys vs pattern keys across all transactions
 *  - how the exact merchant rules consolidate into pattern rules
 *    (agreeing groups collapse; conflicts are listed and left alone)
 *  - how many currently-Uncategorised rows the consolidated pattern
 *    rules, then pattern-level evidence, would categorise
 *
 * Usage:
 *   DATABASE_URL=... npx tsx scripts/pattern-rules-analysis.ts
 *   DATABASE_URL=... npx tsx scripts/pattern-rules-analysis.ts --apply
 *
 * --apply performs ONLY the rule consolidation (insert pattern rules,
 * delete the exact rules they replace). It never recategorises
 * transactions; the Review queue (grouped by pattern) is where the
 * backlog gets cleared. Requires migration 0004 (merchant_rules.is_pattern).
 */
import { and, count, eq, sql } from "drizzle-orm";
import { getDb } from "../src/lib/db/client";
import { accounts, categories, merchantRules, transactions } from "../src/lib/db/schema";
import { formatMoney } from "../src/lib/format";
import { analysePatternCoverage, planRuleConsolidation, type RuleRow, type TxAggRow } from "../src/lib/pattern-analysis";

async function main() {
  const apply = process.argv.includes("--apply");
  const db = getDb();

  const ruleRows = await db
    .select({
      accountSlug: accounts.slug,
      merchantKey: merchantRules.merchantKey,
      isPattern: merchantRules.isPattern,
      categoryName: categories.name,
    })
    .from(merchantRules)
    .innerJoin(accounts, eq(merchantRules.accountId, accounts.id))
    .innerJoin(categories, eq(merchantRules.categoryId, categories.id));
  const rules: RuleRow[] = ruleRows;

  const txRows = await db
    .select({
      accountSlug: accounts.slug,
      merchant: transactions.merchant,
      categoryName: categories.name,
      n: count(),
      debitCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} THEN ${transactions.amountCents} ELSE 0 END), 0)::bigint`,
      creditCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.isDebit} THEN 0 ELSE ${transactions.amountCents} END), 0)::bigint`,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .groupBy(accounts.slug, transactions.merchant, categories.name);
  const txs: TxAggRow[] = txRows.map((r) => ({
    accountSlug: r.accountSlug,
    merchant: r.merchant,
    categoryName: r.categoryName,
    count: r.n,
    debitCents: Number(r.debitCents),
    creditCents: Number(r.creditCents),
  }));

  const plan = planRuleConsolidation(rules);
  const coverage = analysePatternCoverage({ rules, transactions: txs, plan });

  const exactRules = rules.filter((r) => !r.isPattern).length;
  const patternRules = rules.length - exactRules;
  console.log("=== Merchant space ===");
  console.log(`Distinct exact merchant keys (per account): ${coverage.distinctExactMerchants.toLocaleString()}`);
  console.log(`Distinct pattern keys (per account):        ${coverage.distinctPatternKeys.toLocaleString()}`);
  console.log(`Rules today: ${exactRules.toLocaleString()} exact, ${patternRules.toLocaleString()} pattern`);
  console.log("");
  console.log("=== Rule consolidation plan ===");
  console.log(
    `${plan.proposals.length.toLocaleString()} pattern rule(s) would replace ${plan.replacedExactRules.toLocaleString()} exact rule(s); ` +
      `${plan.unchangedExactRules.toLocaleString()} exact rule(s) unchanged (digit-only merchants).`,
  );
  const biggest = [...plan.proposals].sort((a, b) => b.replaces.length - a.replaces.length).slice(0, 15);
  for (const p of biggest) {
    console.log(
      `  [${p.accountSlug}] "${p.patternKey}" -> ${p.categoryName} (replaces ${p.replaces.length} exact rule(s)${p.existingPatternRule ? ", pattern rule already exists" : ""})`,
    );
  }
  if (plan.conflicts.length > 0) {
    console.log(`Conflicts (exact rules kept, review by hand): ${plan.conflicts.length.toLocaleString()}`);
    for (const c of plan.conflicts.slice(0, 20)) {
      const detail = c.byCategory.map((b) => `${b.categoryName} x${b.ruleKeys.length}`).join("; ");
      console.log(`  [${c.accountSlug}] "${c.patternKey}": ${detail}`);
    }
    if (plan.conflicts.length > 20) console.log(`  ... and ${plan.conflicts.length - 20} more`);
  }
  console.log("");
  console.log("=== Uncategorised coverage ===");
  console.log(
    `Uncategorised now: ${coverage.uncategorisedRows.toLocaleString()} row(s), ${formatMoney(coverage.uncategorisedAbsCents)}`,
  );
  const printBreakdown = (label: string, section: typeof coverage.byPatternRule) => {
    console.log(`${label}: ${section.rows.toLocaleString()} row(s), ${formatMoney(section.absCents)}`);
    for (const [categoryName, tally] of Object.entries(section.byCategory).sort((a, b) => b[1].rows - a[1].rows)) {
      console.log(`    ${categoryName}: ${tally.rows.toLocaleString()} row(s), ${formatMoney(tally.absCents)}`);
    }
  };
  printBreakdown("Categorisable by consolidated pattern rules", coverage.byPatternRule);
  printBreakdown("Then by pattern-level evidence (review suggestions)", coverage.byPatternEvidence);
  console.log(
    `Remaining for manual review: ${coverage.remaining.rows.toLocaleString()} row(s), ${formatMoney(coverage.remaining.absCents)}`,
  );

  if (!apply) {
    console.log("\nDry run only. Re-run with --apply to perform the rule consolidation (no transactions are recategorised).");
    return;
  }

  console.log("\n=== Applying rule consolidation ===");
  const accountRows = await db.select().from(accounts);
  const accountBySlug = new Map(accountRows.map((a) => [a.slug, a]));
  const categoryRows = await db.select().from(categories);
  const categoryByName = new Map(categoryRows.map((c) => [c.name, c]));
  let inserted = 0;
  let deleted = 0;
  for (const proposal of plan.proposals) {
    const account = accountBySlug.get(proposal.accountSlug);
    const category = categoryByName.get(proposal.categoryName);
    if (!account || !category) continue;
    if (!proposal.existingPatternRule) {
      await db
        .insert(merchantRules)
        .values({ accountId: account.id, merchantKey: proposal.patternKey, isPattern: true, categoryId: category.id, source: "manual" })
        .onConflictDoUpdate({
          target: [merchantRules.accountId, merchantRules.merchantKey, merchantRules.isPattern],
          set: { categoryId: category.id, source: "manual" },
        });
      inserted += 1;
    }
    for (const exactKey of proposal.replaces) {
      const removed = await db
        .delete(merchantRules)
        .where(
          and(
            eq(merchantRules.accountId, account.id),
            eq(merchantRules.merchantKey, exactKey),
            eq(merchantRules.isPattern, false),
          ),
        )
        .returning({ id: merchantRules.id });
      deleted += removed.length;
    }
  }
  console.log(`Pattern rules upserted: ${inserted}; exact rules deleted: ${deleted}.`);
  console.log("Transactions were not recategorised; clear the backlog in the Review queue.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
