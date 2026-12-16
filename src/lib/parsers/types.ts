/**
 * Any accounts-table slug (kebab-case). Parsers only ever *detect* the two
 * ANZ formats ("offset" / "credit-card"), but an explicit account override
 * may name any account in the DB.
 */
export type AccountSlug = string;
export type StatementFormat = "seed" | "csv-offset" | "csv-cc" | "csv-generic" | "pdf";

export interface ParsedRow {
  accountSlug: AccountSlug;
  date: string; // YYYY-MM-DD
  description: string;
  merchant: string;
  amountCents: number; // positive
  isDebit: boolean;
  balanceCents: number | null;
  csvCategory: string | null;
  raw: Record<string, string>;
}

export interface ParseResult {
  format: StatementFormat;
  detectedAccount: AccountSlug;
  rows: ParsedRow[];
  warnings: string[];
}
