import { merchantKey } from "./merchant";

/**
 * Pattern keys for merchant rules: a coarser normalisation that strips
 * the parts of a bank description that vary between transactions of the
 * same merchant — reference numbers, store numbers, card suffixes and
 * embedded dates — so one rule can cover every variant instead of each
 * reference-numbered string needing its own exact rule.
 *
 * Examples:
 *   TRANSFERREFERENCE716018713            -> TRANSFERREFERENCE
 *   PAYMENT TOG00DSTARTMCKINN201518480759 -> TOGOODSTARTMCKINN
 *   PAY/SALARY FROM WILSON PRIDE PAY FOR 7/16/2015
 *                                         -> PAY SALARY FROM WILSON PRIDE PAY FOR
 *   15/11/2026 8330 WOOLWORTHS/1239 NEPEAN HW CHELTENHAM
 *                                         -> WOOLWORTHS NEPEAN HW CHELTENHAM
 *   COLES 0595                            -> COLES
 *   7-ELEVEN                              -> 7 ELEVEN (short digit runs survive)
 *   001002 (cheque)                       -> 001002 (fallback: exact key)
 *
 * Rule matching consults exact merchant-key rules first, then pattern
 * rules, so a specific decision for one variant still wins over the
 * pattern that covers it.
 */

const DATE_PATTERNS: RegExp[] = [
  // 2026-11-15, 2026/11/15
  /\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b/g,
  // 15/11/2026, 7/16/2015 (AU and US order both occur)
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g,
  // 15-11-2026 (4-digit year only, so 7-ELEVEN is not mistaken for a date)
  /\b\d{1,2}-\d{1,2}-\d{4}\b/g,
];

/** Digit runs at least this long are treated as references and removed. */
export const MIN_REFERENCE_DIGITS = 4;

/**
 * A pattern key is usable for pattern matching when it still carries at
 * least two letters. Digit-only merchants (cheque numbers such as
 * "001002") and near-empty reductions fall back to the exact key so
 * they stay individually managed.
 */
export function isUsablePatternKey(key: string): boolean {
  return (key.match(/[A-Z]/g)?.length ?? 0) >= 2;
}

function patternToken(token: string): string {
  // OCR zero-for-O inside a word: G00DSTART -> GOODSTART (each zero
  // folds). A zero folds only when the nearest non-zero neighbours on
  // both sides are letters; zeros next to other digits are left alone
  // (600 Bourke St is a real address number).
  const chars = [...token];
  const folded = chars
    .map((c, i) => {
      if (c !== "0") return c;
      let left = i - 1;
      while (left >= 0 && chars[left] === "0") left -= 1;
      let right = i + 1;
      while (right < chars.length && chars[right] === "0") right += 1;
      const leftIsLetter = left >= 0 && chars[left] >= "A" && chars[left] <= "Z";
      const rightIsLetter = right < chars.length && chars[right] >= "A" && chars[right] <= "Z";
      return leftIsLetter && rightIsLetter ? "O" : c;
    })
    .join("");
  return folded.replace(new RegExp(`\\d{${MIN_REFERENCE_DIGITS},}`, "g"), "");
}

/**
 * Pattern key for a merchant string (raw or already normalised).
 * Falls back to the exact merchant key when the pattern would carry
 * fewer than two letters.
 */
export function merchantPatternKey(input: string): string {
  const exact = merchantKey(input);
  let s = exact;
  for (const re of DATE_PATTERNS) s = s.replace(re, " ");
  const pattern = s
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map(patternToken)
    .filter(Boolean)
    .join(" ");
  return isUsablePatternKey(pattern) ? pattern : exact;
}

/** True when a merchant falls under a pattern key. */
export function matchesPatternScope(merchant: string, patternKey: string): boolean {
  return merchantPatternKey(merchant) === patternKey;
}

/** True when an exact rule key belongs to a pattern (its pattern key matches). */
export function exactRuleMatchesPattern(ruleKey: string, patternKey: string): boolean {
  return merchantPatternKey(ruleKey) === patternKey;
}

export interface RuleIdentity {
  key: string;
  isPattern: boolean;
}

/**
 * The rule a merchant-scope edit should upsert for a merchant: a
 * pattern rule keyed by the pattern key, or — for digit-only merchants
 * whose pattern falls back to the exact key — an exact rule.
 */
export function ruleForMerchantEdit(merchant: string): RuleIdentity {
  const key = merchantPatternKey(merchant);
  return { key, isPattern: isUsablePatternKey(key) };
}

export interface UndoRulePlanEntry {
  accountId: string;
  /** Pattern key (or exact key when isPattern is false). */
  key: string;
  isPattern: boolean;
  action: "set" | "delete";
  /** Category to restore when action is "set". */
  categoryId?: string;
}

/**
 * Plan merchant-rule restoration when undoing a merchant-scope edit
 * group. Edits are grouped by (account, pattern key): when every edit
 * in the group shares one previous category the rule is restored to
 * it; otherwise the rule state cannot be reconstructed from the edit
 * log and the rule is deleted (the pre-pattern behaviour for exact
 * rules, generalised). Pure: the caller performs the DB writes,
 * including aligning exact rules that fall under a restored pattern.
 */
export function planMerchantRuleRestore(
  edits: { accountId: string; merchant: string; prevCategoryId: string }[],
): UndoRulePlanEntry[] {
  const groups = new Map<string, { accountId: string; key: string; prevIds: Set<string> }>();
  for (const edit of edits) {
    const key = merchantPatternKey(edit.merchant);
    const mapKey = `${edit.accountId}|${key}`;
    let group = groups.get(mapKey);
    if (!group) {
      group = { accountId: edit.accountId, key, prevIds: new Set() };
      groups.set(mapKey, group);
    }
    group.prevIds.add(edit.prevCategoryId);
  }
  return [...groups.values()].map(({ accountId, key, prevIds }) => {
    const isPattern = isUsablePatternKey(key);
    if (prevIds.size === 1) {
      const [categoryId] = [...prevIds];
      return { accountId, key, isPattern, action: "set" as const, categoryId };
    }
    return { accountId, key, isPattern, action: "delete" as const };
  });
}
