import Papa from "papaparse";
import { parseDateFlexible, parseMoneyToCents } from "../format";
import { normalizeMerchant } from "../merchant";
import type { AccountSlug, ParseResult, ParsedRow } from "./types";

type CsvRecord = Record<string, string>;

function normalizeHeaders(fields: string[] | undefined): string[] {
  return (fields ?? []).map((f) => f.trim().toLowerCase());
}

function get(record: CsvRecord, ...keys: string[]): string {
  for (const key of keys) {
    for (const actual of Object.keys(record)) {
      if (actual.trim().toLowerCase() === key) return (record[actual] ?? "").trim();
    }
  }
  return "";
}

function findHeader(headers: string[], candidates: string[]): string | null {
  for (const candidate of candidates) {
    const found = headers.find((h) => h === candidate || h.includes(candidate));
    if (found) return found;
  }
  return null;
}

export function parseCsvStatement(text: string, accountOverride?: AccountSlug): ParseResult {
  const parsed = Papa.parse<CsvRecord>(text, { header: true, skipEmptyLines: "greedy" });
  const headers = normalizeHeaders(parsed.meta.fields);
  const records = parsed.data.filter((r) => Object.values(r).some((v) => (v ?? "").trim() !== ""));
  const warnings: string[] = [];

  const isOffset = headers.includes("debit") && headers.includes("credit") && headers.includes("description");
  const isCc = headers.includes("processeddate") && headers.includes("type") && headers.includes("amount");

  if (isOffset) {
    const rows: ParsedRow[] = [];
    records.forEach((r, i) => {
      const date = parseDateFlexible(get(r, "date"));
      const debit = parseMoneyToCents(get(r, "debit"));
      const credit = parseMoneyToCents(get(r, "credit"));
      if (!date || (debit === null && credit === null)) {
        warnings.push(`Row ${i + 2}: could not parse date or amount; skipped in preview.`);
        return;
      }
      const isDebit = debit !== null && debit !== 0;
      const description = get(r, "description");
      rows.push({
        accountSlug: accountOverride ?? "offset",
        date,
        description,
        merchant: normalizeMerchant(description),
        amountCents: Math.abs(isDebit ? (debit as number) : (credit as number)),
        isDebit,
        balanceCents: parseMoneyToCents(get(r, "balance")),
        csvCategory: get(r, "category") || null,
        raw: r,
      });
    });
    return { format: "csv-offset", detectedAccount: accountOverride ?? "offset", rows, warnings };
  }

  if (isCc) {
    const rows: ParsedRow[] = [];
    records.forEach((r, i) => {
      const date = parseDateFlexible(get(r, "date"));
      const amount = parseMoneyToCents(get(r, "amount"));
      if (!date || amount === null) {
        warnings.push(`Row ${i + 2}: could not parse date or amount; skipped in preview.`);
        return;
      }
      const type = get(r, "type").toLowerCase();
      const description = get(r, "description");
      rows.push({
        accountSlug: accountOverride ?? "credit-card",
        date,
        description,
        merchant: normalizeMerchant(description),
        amountCents: Math.abs(amount),
        isDebit: type !== "credit",
        balanceCents: parseMoneyToCents(get(r, "balance")),
        csvCategory: get(r, "category") || null,
        raw: r,
      });
    });
    return { format: "csv-cc", detectedAccount: accountOverride ?? "credit-card", rows, warnings };
  }

  // Generic CSV: map common header variants.
  const dateHeader = findHeader(headers, ["transaction date", "date", "posted date", "value date"]);
  const descHeader = findHeader(headers, ["description", "details", "narrative", "merchant", "payee", "memo"]);
  const amountHeader = findHeader(headers, ["amount", "transaction amount", "value"]);
  const debitHeader = findHeader(headers, ["debit", "withdrawal", "money out"]);
  const creditHeader = findHeader(headers, ["credit", "deposit", "money in"]);
  const balanceHeader = findHeader(headers, ["balance", "running balance"]);
  const categoryHeader = findHeader(headers, ["category"]);

  if (!dateHeader || !descHeader || (!amountHeader && !debitHeader && !creditHeader)) {
    return {
      format: "csv-generic",
      detectedAccount: accountOverride ?? "offset",
      rows: [],
      warnings: [
        `Could not recognise CSV headers (${headers.join(", ")}). Expected a date, description and amount/debit/credit columns.`,
      ],
    };
  }

  const rows: ParsedRow[] = [];
  records.forEach((r, i) => {
    const date = parseDateFlexible(get(r, dateHeader));
    if (!date) {
      warnings.push(`Row ${i + 2}: could not parse date; skipped in preview.`);
      return;
    }
    let amountCents: number | null = null;
    let isDebit = true;
    if (amountHeader) {
      const signed = parseMoneyToCents(get(r, amountHeader));
      if (signed === null) {
        warnings.push(`Row ${i + 2}: could not parse amount; skipped in preview.`);
        return;
      }
      isDebit = signed < 0;
      amountCents = Math.abs(signed);
    } else {
      const debit = debitHeader ? parseMoneyToCents(get(r, debitHeader)) : null;
      const credit = creditHeader ? parseMoneyToCents(get(r, creditHeader)) : null;
      if (debit === null && credit === null) {
        warnings.push(`Row ${i + 2}: could not parse amount; skipped in preview.`);
        return;
      }
      isDebit = debit !== null && debit !== 0;
      amountCents = Math.abs(isDebit ? (debit as number) : (credit as number));
    }
    const description = get(r, descHeader);
    rows.push({
      accountSlug: accountOverride ?? "offset",
      date,
      description,
      merchant: normalizeMerchant(description),
      amountCents: amountCents as number,
      isDebit,
      balanceCents: balanceHeader ? parseMoneyToCents(get(r, balanceHeader)) : null,
      csvCategory: categoryHeader ? get(r, categoryHeader) || null : null,
      raw: r,
    });
  });
  return { format: "csv-generic", detectedAccount: accountOverride ?? "offset", rows, warnings };
}
