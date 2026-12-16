/**
 * Account options for filter/ledger UI, derived from the accounts table so
 * newly added accounts (extra cards, savings accounts, ...) appear without
 * code changes. Ordering: transaction/offset-style accounts first, then
 * credit cards, each group by name.
 */

export interface AccountOption {
  slug: string;
  name: string;
  kind: string;
}

/** Slugs are lowercase kebab-case; "all" is reserved for "all accounts". */
export const ACCOUNT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isAccountSlug(v: string | null | undefined): v is string {
  return !!v && v !== "all" && ACCOUNT_SLUG_RE.test(v);
}

export function sortAccountOptions<T extends AccountOption>(accounts: readonly T[]): T[] {
  const rank = (a: AccountOption) => (a.kind === "credit-card" ? 1 : 0);
  return [...accounts].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Fallback used only when the accounts table cannot be read (e.g. no DB). */
export const FALLBACK_ACCOUNT_OPTIONS: AccountOption[] = [
  { slug: "offset", name: "Hopkin Offset", kind: "transaction" },
  { slug: "credit-card", name: "ANZ Credit Card", kind: "credit-card" },
];
