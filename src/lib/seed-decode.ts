import { inflateSync } from "node:zlib";

export interface SeedRow {
  accountSlug: "credit-card" | "offset";
  date: string;
  description: string;
  merchant: string;
  category: string;
  isDebit: boolean;
  amountCents: number;
  balanceCents: number | null;
}

export function dollarsToCents(value: number): number {
  return Math.round(value * 100);
}

/**
 * Decode the legacy finance_data.js payload:
 * window.FINANCE_DATA_B64 = "<zlib-deflate + base64 JSON>"
 * JSON is columnar arrays: [acct, date, description, merchant, category,
 * isDebit, amountDollars, balanceDollars]
 * acct: 0 = Credit Card, 1 = Hopkin Offset.
 */
export function decodeSeedData(fileText: string): SeedRow[] {
  const match = fileText.match(/FINANCE_DATA_B64\s*=\s*"([^"]+)"/);
  if (!match) throw new Error("FINANCE_DATA_B64 not found in seed file");
  const json = inflateSync(Buffer.from(match[1], "base64")).toString("utf8");
  const cols = JSON.parse(json) as unknown[];
  if (!Array.isArray(cols) || cols.length !== 8 || !cols.every((c) => Array.isArray(c))) {
    throw new Error("Seed payload is not the expected 8-column format");
  }
  const [acct, date, description, merchant, category, isDebit, amount, balance] = cols as [
    number[],
    string[],
    string[],
    string[],
    string[],
    number[],
    number[],
    (number | null)[],
  ];
  const n = date.length;
  const rows: SeedRow[] = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      accountSlug: acct[i] === 1 ? "offset" : "credit-card",
      date: date[i],
      description: description[i] ?? "",
      merchant: merchant[i] ?? "",
      category: category[i] ?? "Uncategorised",
      isDebit: isDebit[i] === 1,
      amountCents: dollarsToCents(amount[i] ?? 0),
      balanceCents: balance[i] === null || balance[i] === undefined ? null : dollarsToCents(balance[i] as number),
    });
  }
  return rows;
}

/** Mode category per (accountSlug, merchantKey) — used to build seed merchant rules. */
export function modeCategoryByMerchant(
  rows: { accountSlug: string; merchant: string; category: string }[],
  keyFn: (merchant: string) => string,
): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const key = `${row.accountSlug}|${keyFn(row.merchant)}`;
    let byCategory = counts.get(key);
    if (!byCategory) {
      byCategory = new Map();
      counts.set(key, byCategory);
    }
    byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + 1);
  }
  const result = new Map<string, string>();
  for (const [key, byCategory] of counts) {
    let best = "";
    let bestCount = -1;
    for (const [category, count] of byCategory) {
      if (count > bestCount) {
        best = category;
        bestCount = count;
      }
    }
    result.set(key, best);
  }
  return result;
}
