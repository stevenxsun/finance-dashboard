export type AccountSlug = "offset" | "credit-card";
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
