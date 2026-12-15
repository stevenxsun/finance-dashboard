/**
 * Conservative merchant normalization for uploads and rule matching.
 * Uppercase, strip common payment prefixes, collapse whitespace,
 * strip trailing location/state tokens and trailing store numbers.
 */

const PREFIXES = [
  "EFTPOS",
  "VISA DEBIT",
  "VISA PURCHASE",
  "DEBIT CARD PURCHASE",
  "DEBIT CARD",
  "CARD PURCHASE",
  "POS",
  "PURCHASE",
  "PAYMENT TO",
  "PAYMENT",
  "DIRECT DEBIT",
  "BPAY",
  "TRANSFER TO",
  "TRANSFER FROM",
  "OSKO PAYMENT",
  "OSKO",
  "WITHDRAWAL",
  "ATM WITHDRAWAL",
  "ATM",
  "ONLINE PURCHASE",
  "INTERNET PURCHASE",
];

const STATE_TOKENS = new Set(["VIC", "NSW", "QLD", "SA", "WA", "TAS", "NT", "ACT", "AU", "AUS", "AUSTRALIA"]);

export function normalizeMerchant(raw: string): string {
  let s = raw.toUpperCase().replace(/[^A-Z0-9&'./ -]+/g, " ");
  s = s.replace(/\s+/g, " ").trim();

  // Strip leading payment prefixes (possibly repeated).
  let changed = true;
  while (changed) {
    changed = false;
    for (const prefix of PREFIXES) {
      if (s === prefix) {
        s = "";
        changed = true;
        break;
      }
      if (s.startsWith(prefix + " ")) {
        s = s.slice(prefix.length + 1).trim();
        changed = true;
        break;
      }
    }
  }

  // Drop trailing tokens: state codes, pure numbers (store numbers), and
  // short numeric codes. Conservative: only from the end, repeatedly.
  const tokens = s.split(" ").filter(Boolean);
  while (tokens.length > 1) {
    const last = tokens[tokens.length - 1];
    if (STATE_TOKENS.has(last) || /^\d+$/.test(last) || /^#\d+$/.test(last)) {
      tokens.pop();
    } else {
      break;
    }
  }
  s = tokens.join(" ").trim();
  return s || raw.toUpperCase().replace(/\s+/g, " ").trim();
}

/** Rule-matching key: normalized merchant. Idempotent for already-normalized values. */
export function merchantKey(merchant: string): string {
  return normalizeMerchant(merchant);
}
