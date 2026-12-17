export interface AccountDateRange {
  minDate: string | null;
  maxDate: string | null;
}

export interface AccountsPeriod {
  from: string;
  to: string;
  /** True when neither shared filter bound was set ("All time"). */
  isAllTime: boolean;
  /** Human label for the period line on the Accounts tab. */
  label: string;
}

const FALLBACK_FROM = "1900-01-01";
const FALLBACK_TO = "9999-12-31";

/**
 * Resolve the Accounts tab period.
 *
 * Explicit shared-filter bounds always win. A missing bound falls back to
 * the actual span of the data (earliest / latest transaction date across
 * all accounts) rather than a hardcoded window, so "All time" really
 * covers every account — including older cards whose activity ended
 * years before the seed-era window.
 */
export function resolveAccountsPeriod(
  filters: { from?: string; to?: string },
  ranges: AccountDateRange[],
): AccountsPeriod {
  const mins = ranges.map((r) => r.minDate).filter((d): d is string => Boolean(d));
  const maxs = ranges.map((r) => r.maxDate).filter((d): d is string => Boolean(d));
  const dataFrom = mins.length ? mins.reduce((a, b) => (a < b ? a : b)) : FALLBACK_FROM;
  const dataTo = maxs.length ? maxs.reduce((a, b) => (a > b ? a : b)) : FALLBACK_TO;

  const from = filters.from ?? dataFrom;
  const to = filters.to ?? dataTo;
  const isAllTime = !filters.from && !filters.to;
  const label = isAllTime
    ? `All time (${from} to ${to})`
    : `${from} to ${to} (shared filters above)`;
  return { from, to, isAllTime, label };
}
