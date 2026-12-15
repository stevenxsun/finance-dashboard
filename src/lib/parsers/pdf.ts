import { parseDateFlexible, parseMoneyToCents } from "../format";
import { normalizeMerchant } from "../merchant";
import type { AccountSlug, ParseResult, ParsedRow } from "./types";

/**
 * ANZ statement line patterns (text extracted from PDF):
 *   12 Jan 2025  DESCRIPTION TEXT  123.45  1,234.56
 *   12/01/2025   DESCRIPTION TEXT  -123.45
 *   12 Jan 25    DESCRIPTION TEXT  123.45 DR  1,234.56
 * Lines that look like transaction lines (contain a date) but fail to parse
 * become warnings — never silently dropped.
 */
const DATE_AT_START =
  /^(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s+(.+)$/i;
const MONEY = /-?\$?[\d,]+\.\d{2}/g;

export function parsePdfText(text: string, accountOverride?: AccountSlug): ParseResult {
  const account: AccountSlug = accountOverride ?? "offset";
  const warnings: string[] = [];
  const rows: ParsedRow[] = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((rawLine, idx) => {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) return;
    const match = line.match(DATE_AT_START);
    if (!match) return; // headers/footers/continuation lines

    const dateText = match[1].replace(/(\d{1,2}\s+[A-Za-z]{3})[a-z]*\s+(\d{2})$/i, "$1 20$2");
    const date = parseDateFlexible(dateText) ?? parseDateFlexible(match[1]);
    const rest = match[2];
    const monies = [...rest.matchAll(MONEY)].map((m) => m[0]);

    if (!date || monies.length === 0) {
      warnings.push(`Line ${idx + 1}: looks like a transaction but could not be parsed: "${line.slice(0, 120)}"`);
      return;
    }

    // Last money value is usually the running balance when 2+ values present;
    // the amount is the first money value after the description.
    const amountText = monies[0];
    const balanceText = monies.length >= 2 ? monies[monies.length - 1] : null;
    const descEnd = rest.indexOf(amountText);
    const description = rest.slice(0, descEnd).replace(/\s+(DR|CR)$/i, "").trim();
    if (!description) {
      warnings.push(`Line ${idx + 1}: could not extract a description: "${line.slice(0, 120)}"`);
      return;
    }

    const afterAmount = rest.slice(descEnd + amountText.length);
    const hasDr = /\bDR\b/i.test(afterAmount) || /\bDR\b/i.test(description);
    const hasCr = /\bCR\b/i.test(afterAmount);
    const amountCentsRaw = parseMoneyToCents(amountText);
    if (amountCentsRaw === null) {
      warnings.push(`Line ${idx + 1}: could not parse amount: "${line.slice(0, 120)}"`);
      return;
    }
    const isDebit = hasCr ? false : hasDr ? true : amountCentsRaw >= 0;

    rows.push({
      accountSlug: account,
      date,
      description,
      merchant: normalizeMerchant(description),
      amountCents: Math.abs(amountCentsRaw),
      isDebit,
      balanceCents: balanceText ? parseMoneyToCents(balanceText) : null,
      csvCategory: null,
      raw: { line },
    });
  });

  if (rows.length === 0) {
    warnings.push("No transaction lines could be parsed from this PDF. Check that it is a text-based ANZ statement (not a scanned image).");
  }
  return { format: "pdf", detectedAccount: account, rows, warnings };
}

export async function parsePdfStatement(buffer: Uint8Array, accountOverride?: AccountSlug): Promise<ParseResult> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(buffer);
  const { text } = await extractText(pdf, { mergePages: true });
  const joined = Array.isArray(text) ? text.join("\n") : text;
  return parsePdfText(joined, accountOverride);
}
