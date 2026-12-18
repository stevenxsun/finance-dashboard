import { UNCATEGORISED } from "./holistic";
import { merchantKey } from "./merchant";
import { isUsablePatternKey, merchantPatternKey } from "./merchant-pattern";

/**
 * Pure analysis behind scripts/pattern-rules-analysis.ts: plan the
 * consolidation of exact merchant rules into pattern rules, and measure
 * how much of the Uncategorised backlog pattern rules + pattern-level
 * evidence would clear. No DB access — the script feeds it rows.
 */

export interface RuleRow {
  accountSlug: string;
  merchantKey: string;
  isPattern: boolean;
  categoryName: string;
}

export interface PatternRuleProposal {
  accountSlug: string;
  patternKey: string;
  categoryName: string;
  /** Exact rule keys this pattern rule replaces. */
  replaces: string[];
  /** True when a pattern rule already exists and only exact rules are redundant. */
  existingPatternRule: boolean;
}

export interface PatternConflict {
  accountSlug: string;
  patternKey: string;
  /** Category -> exact rule keys pointing at it (pattern rule shown as "(pattern rule)"). */
  byCategory: { categoryName: string; ruleKeys: string[] }[];
}

export interface ConsolidationPlan {
  proposals: PatternRuleProposal[];
  conflicts: PatternConflict[];
  /** Exact rules left alone (digit-only fallback patterns). */
  unchangedExactRules: number;
  /** Exact rules the proposals would remove. */
  replacedExactRules: number;
}

/**
 * Group exact rules by (account, pattern key). A group whose rules all
 * agree on one category collapses into a single pattern rule; groups
 * split across categories are conflicts and keep their exact rules.
 * An existing pattern rule for the group joins the vote: agreement
 * makes the exact rules redundant, disagreement is a conflict.
 * Digit-only patterns (cheque numbers) are never consolidated.
 */
export function planRuleConsolidation(rules: RuleRow[]): ConsolidationPlan {
  const groups = new Map<string, { accountSlug: string; patternKey: string; exact: RuleRow[]; pattern: RuleRow[] }>();
  let unchangedExactRules = 0;
  for (const rule of rules) {
    if (rule.isPattern) {
      const mapKey = `${rule.accountSlug}|${rule.merchantKey}`;
      let group = groups.get(mapKey);
      if (!group) {
        group = { accountSlug: rule.accountSlug, patternKey: rule.merchantKey, exact: [], pattern: [] };
        groups.set(mapKey, group);
      }
      group.pattern.push(rule);
      continue;
    }
    const patternKey = merchantPatternKey(rule.merchantKey);
    if (!isUsablePatternKey(patternKey)) {
      unchangedExactRules += 1;
      continue;
    }
    const mapKey = `${rule.accountSlug}|${patternKey}`;
    let group = groups.get(mapKey);
    if (!group) {
      group = { accountSlug: rule.accountSlug, patternKey, exact: [], pattern: [] };
      groups.set(mapKey, group);
    }
    group.exact.push(rule);
  }

  const proposals: PatternRuleProposal[] = [];
  const conflicts: PatternConflict[] = [];
  let replacedExactRules = 0;
  for (const group of groups.values()) {
    if (group.exact.length === 0) continue; // pattern rule with nothing to absorb
    const byCategory = new Map<string, string[]>();
    for (const rule of group.exact) {
      const list = byCategory.get(rule.categoryName) ?? [];
      list.push(rule.merchantKey);
      byCategory.set(rule.categoryName, list);
    }
    for (const rule of group.pattern) {
      const list = byCategory.get(rule.categoryName) ?? [];
      list.push("(pattern rule)");
      byCategory.set(rule.categoryName, list);
    }
    if (byCategory.size === 1) {
      const [categoryName] = [...byCategory.keys()];
      proposals.push({
        accountSlug: group.accountSlug,
        patternKey: group.patternKey,
        categoryName,
        replaces: group.exact.map((r) => r.merchantKey).sort(),
        existingPatternRule: group.pattern.length > 0,
      });
      replacedExactRules += group.exact.length;
    } else {
      conflicts.push({
        accountSlug: group.accountSlug,
        patternKey: group.patternKey,
        byCategory: [...byCategory.entries()]
          .map(([categoryName, ruleKeys]) => ({ categoryName, ruleKeys: ruleKeys.sort() }))
          .sort((a, b) => a.categoryName.localeCompare(b.categoryName)),
      });
    }
  }
  proposals.sort((a, b) => a.accountSlug.localeCompare(b.accountSlug) || a.patternKey.localeCompare(b.patternKey));
  conflicts.sort((a, b) => a.accountSlug.localeCompare(b.accountSlug) || a.patternKey.localeCompare(b.patternKey));
  return { proposals, conflicts, unchangedExactRules, replacedExactRules };
}

export interface TxAggRow {
  accountSlug: string;
  merchant: string;
  categoryName: string;
  count: number;
  debitCents: number;
  creditCents: number;
}

export interface CategoryTally {
  rows: number;
  absCents: number;
}

export interface PatternCoverage {
  distinctExactMerchants: number;
  distinctPatternKeys: number;
  uncategorisedRows: number;
  uncategorisedAbsCents: number;
  /** Uncategorised rows an effective pattern rule would categorise. */
  byPatternRule: { rows: number; absCents: number; byCategory: Record<string, CategoryTally> };
  /** Remaining rows pattern-level evidence (strict majority, >= 2 rows) would categorise. */
  byPatternEvidence: { rows: number; absCents: number; byCategory: Record<string, CategoryTally> };
  /** Uncategorised rows neither source reaches. */
  remaining: { rows: number; absCents: number };
}

function tally(map: Record<string, CategoryTally>, categoryName: string, rows: number, absCents: number): void {
  const entry = map[categoryName] ?? { rows: 0, absCents: 0 };
  entry.rows += rows;
  entry.absCents += absCents;
  map[categoryName] = entry;
}

/**
 * Measure pattern coverage over aggregated transaction rows. Effective
 * pattern rules are the existing pattern rules plus the consolidation
 * proposals. Pattern evidence mirrors the review queue's suggestion
 * bar (strict-majority category with at least 2 supporting rows),
 * computed per account. Exact-rule coverage is not counted here: rows
 * still Uncategorised despite an exact rule would already have been
 * categorised at import or by the edit that created the rule.
 */
export function analysePatternCoverage(args: {
  rules: RuleRow[];
  transactions: TxAggRow[];
  plan: ConsolidationPlan;
}): PatternCoverage {
  const { rules, transactions, plan } = args;

  const effectivePatternRules = new Map<string, string>(); // account|pattern -> category
  for (const rule of rules) {
    if (rule.isPattern) effectivePatternRules.set(`${rule.accountSlug}|${rule.merchantKey}`, rule.categoryName);
  }
  for (const proposal of plan.proposals) {
    effectivePatternRules.set(`${proposal.accountSlug}|${proposal.patternKey}`, proposal.categoryName);
  }

  // Per-account pattern evidence from categorised rows.
  const evidence = new Map<string, Map<string, number>>(); // account|pattern -> category -> rows
  const exactMerchants = new Set<string>();
  const patternKeys = new Set<string>();
  for (const tx of transactions) {
    exactMerchants.add(`${tx.accountSlug}|${merchantKey(tx.merchant)}`);
    const patternKey = merchantPatternKey(tx.merchant);
    patternKeys.add(`${tx.accountSlug}|${patternKey}`);
    if (tx.categoryName === UNCATEGORISED || !isUsablePatternKey(patternKey)) continue;
    const mapKey = `${tx.accountSlug}|${patternKey}`;
    let byCategory = evidence.get(mapKey);
    if (!byCategory) {
      byCategory = new Map();
      evidence.set(mapKey, byCategory);
    }
    byCategory.set(tx.categoryName, (byCategory.get(tx.categoryName) ?? 0) + tx.count);
  }

  const coverage: PatternCoverage = {
    distinctExactMerchants: exactMerchants.size,
    distinctPatternKeys: patternKeys.size,
    uncategorisedRows: 0,
    uncategorisedAbsCents: 0,
    byPatternRule: { rows: 0, absCents: 0, byCategory: {} },
    byPatternEvidence: { rows: 0, absCents: 0, byCategory: {} },
    remaining: { rows: 0, absCents: 0 },
  };

  for (const tx of transactions) {
    if (tx.categoryName !== UNCATEGORISED) continue;
    const absCents = tx.debitCents + tx.creditCents;
    coverage.uncategorisedRows += tx.count;
    coverage.uncategorisedAbsCents += absCents;
    const patternKey = merchantPatternKey(tx.merchant);
    const mapKey = `${tx.accountSlug}|${patternKey}`;

    const ruleCategory = effectivePatternRules.get(mapKey);
    if (ruleCategory) {
      coverage.byPatternRule.rows += tx.count;
      coverage.byPatternRule.absCents += absCents;
      tally(coverage.byPatternRule.byCategory, ruleCategory, tx.count, absCents);
      continue;
    }

    let evidenceCategory: string | null = null;
    const byCategory = evidence.get(mapKey);
    if (byCategory) {
      const ranked = [...byCategory.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const total = ranked.reduce((sum, [, n]) => sum + n, 0);
      const [topCategory, topCount] = ranked[0];
      const tied = ranked.length > 1 && ranked[1][1] === topCount;
      if (!tied && topCount >= 2 && topCount * 2 > total) evidenceCategory = topCategory;
    }
    if (evidenceCategory) {
      coverage.byPatternEvidence.rows += tx.count;
      coverage.byPatternEvidence.absCents += absCents;
      tally(coverage.byPatternEvidence.byCategory, evidenceCategory, tx.count, absCents);
    } else {
      coverage.remaining.rows += tx.count;
      coverage.remaining.absCents += absCents;
    }
  }
  return coverage;
}
