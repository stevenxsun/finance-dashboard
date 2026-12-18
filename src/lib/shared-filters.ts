/**
 * Shared filter persistence.
 *
 * The shared filters (period, account, operating-cashflow mode) live in URL
 * search params, which are the source of truth. They are mirrored to
 * localStorage so they survive reloads and fresh visits, and tab navigation
 * carries them across pages. Page-specific params are not shared or stored.
 * Reset is intentionally broader than the shared set: it also clears the
 * page-level `flow` filter (and pagination), while preserving local search
 * state such as `q`, `category`, `type`, and `edited`.
 */

import { isAccountSlug } from "./account-options";

export const SHARED_FILTER_KEYS = ["from", "to", "account", "operating"] as const;

export const FILTER_STORAGE_KEY = "fd-filters-v1";

export interface SharedFilters {
  from?: string;
  to?: string;
  /** Account slug; undefined means "all accounts" (the default). */
  account?: string;
  operating?: boolean;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function dateOk(v: string | null | undefined): string | undefined {
  return v && DATE_RE.test(v) ? v : undefined;
}

/** Normalise raw param values into a SharedFilters, dropping defaults/invalids. */
export function normalizeSharedFilters(
  get: (key: string) => string | null | undefined,
): SharedFilters {
  const accountRaw = get("account");
  return {
    from: dateOk(get("from")),
    to: dateOk(get("to")),
    account: isAccountSlug(accountRaw) ? accountRaw : undefined,
    operating: get("operating") === "1" ? true : undefined,
  };
}

export function extractSharedFilters(params: URLSearchParams): SharedFilters {
  return normalizeSharedFilters((k) => params.get(k));
}

/** True when the URL carries at least one shared-filter key (even a default). */
export function hasSharedParams(params: URLSearchParams): boolean {
  return SHARED_FILTER_KEYS.some((k) => params.has(k));
}

export function isEmptyShared(filters: SharedFilters): boolean {
  return !filters.from && !filters.to && !filters.account && !filters.operating;
}

/** Serialise to plain param values; defaults are omitted. */
export function serializeSharedFilters(filters: SharedFilters): Record<string, string> {
  const out: Record<string, string> = {};
  if (filters.from) out.from = filters.from;
  if (filters.to) out.to = filters.to;
  if (filters.account) out.account = filters.account;
  if (filters.operating) out.operating = "1";
  return out;
}

/**
 * Build a tab/navigation href that carries the current shared filters and
 * drops everything else (pagination, search, category, ...). The Overview
 * chart `series` selection and the transaction `sort` direction are
 * carried too, so they survive tab switches.
 */
export function buildTabHref(path: string, current: URLSearchParams): string {
  const shared = serializeSharedFilters(extractSharedFilters(current));
  const params = new URLSearchParams(shared);
  const series = current.get("series");
  if (series !== null) params.set("series", series);
  const sort = current.get("sort");
  if (sort !== null) params.set("sort", sort);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Decide the params to restore on page load. URL params always win: if the
 * URL already carries any shared key, returns null (nothing to restore).
 * Otherwise merges the stored shared filters into the current params,
 * preserving any page-specific params already present.
 */
export function mergeForRestore(
  current: URLSearchParams,
  stored: SharedFilters | null,
): URLSearchParams | null {
  if (hasSharedParams(current)) return null;
  if (!stored || isEmptyShared(stored)) return null;
  const merged = new URLSearchParams(current);
  for (const [k, v] of Object.entries(serializeSharedFilters(stored))) merged.set(k, v);
  return merged;
}

/** Parse the localStorage payload; invalid data yields null. */
export function parseStoredFilters(raw: string | null): SharedFilters | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const filters = normalizeSharedFilters((k) => {
      const v = parsed[k];
      return typeof v === "string" ? v : undefined;
    });
    return isEmptyShared(filters) ? null : filters;
  } catch {
    return null;
  }
}

export interface SharedFilterChange {
  /** New period start; null clears it, undefined leaves it unchanged. */
  from?: string | null;
  /** New period end; null clears it, undefined leaves it unchanged. */
  to?: string | null;
  /** New account slug ("all" for all accounts); undefined leaves it unchanged. */
  account?: string;
  /** New operating mode; undefined leaves it unchanged. */
  operating?: boolean;
}

/**
 * Apply a shared-filter change to the current params: page-specific params
 * are preserved, pagination resets, and the account key is always written
 * explicitly so the URL keeps a shared key (preventing the localStorage
 * restore from fighting an explicit "all accounts" choice).
 */
export function applySharedFilterChange(
  current: URLSearchParams,
  change: SharedFilterChange,
): URLSearchParams {
  const next = new URLSearchParams(current);
  next.delete("page");
  if (change.from !== undefined) {
    if (change.from) next.set("from", change.from);
    else next.delete("from");
  }
  if (change.to !== undefined) {
    if (change.to) next.set("to", change.to);
    else next.delete("to");
  }
  if (change.account !== undefined) next.set("account", change.account);
  if (change.operating !== undefined) {
    if (change.operating) next.set("operating", "1");
    else next.delete("operating");
  }
  if (!next.has("account")) next.set("account", extractSharedFilters(current).account ?? "all");
  return next;
}

/**
 * Remove the resettable filters for a reset. This includes the shared keys,
 * the page-level `flow` filter, the `sort` direction, and pagination.
 * Other page-local search state (`q`, `category`, `type`, `edited`,
 * `merchant`, ...) is preserved so Reset does not silently discard what
 * the user typed or selected locally.
 */
export function stripSharedFilters(current: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const k of SHARED_FILTER_KEYS) next.delete(k);
  next.delete("flow");
  next.delete("series");
  next.delete("sort");
  next.delete("page");
  return next;
}

/** localStorage payload for a filter set; null means "clear the entry". */
export function sharedFiltersStorageValue(filters: SharedFilters): string | null {
  if (isEmptyShared(filters)) return null;
  return JSON.stringify(serializeSharedFilters(filters));
}
