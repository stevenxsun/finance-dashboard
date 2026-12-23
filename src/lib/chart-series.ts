/**
 * Overview/Trends chart series logic: adaptive time granularity, bucket
 * generation/labelling, gap filling, and the `series` URL param.
 *
 * Granularity scales with the selected period span:
 * - span > 36 months  -> yearly points
 * - span 3–36 months  -> monthly points
 * - span < 3 months   -> weekly points (ISO weeks, Monday start)
 */

export type ChartGranularity = "year" | "month" | "week";

export const GRANULARITY_LABELS: Record<ChartGranularity, string> = {
  year: "Yearly",
  month: "Monthly",
  week: "Weekly",
};

const MS_PER_DAY = 86_400_000;
const DAYS_PER_MONTH = 30.4375; // 365.25 / 12

function parseDate(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Fractional calendar-month span between two YYYY-MM-DD dates: whole
 * calendar months plus the day remainder as a fraction of a month, so
 * 2020-01-01 -> 2023-01-01 is exactly 36 (monthly), and a Jan–Mar quarter
 * (2025-01-01 -> 2025-03-31, ~2.99) stays weekly.
 */
export function spanMonths(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const months = (ty - fy) * 12 + (tm - fm) + (td - fd) / DAYS_PER_MONTH;
  return Math.max(0, months);
}

export function chartGranularity(from: string, to: string): ChartGranularity {
  const months = spanMonths(from, to);
  if (months > 36) return "year";
  if (months >= 3) return "month";
  return "week";
}

/** Bucket key for a YYYY-MM-DD date at the given granularity. */
export function bucketKey(date: string, granularity: ChartGranularity): string {
  if (granularity === "year") return date.slice(0, 4);
  if (granularity === "month") return date.slice(0, 7);
  // ISO week: Monday of the week containing the date.
  const d = parseDate(date);
  const dow = d.getUTCDay(); // 0 = Sunday
  const offset = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + offset);
  return toKey(d);
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Human label for a bucket key. Weekly labels gain a year when the range spans years. */
export function bucketLabel(key: string, granularity: ChartGranularity, multiYear = false): string {
  if (granularity === "year") return key;
  if (granularity === "month") {
    const [y, m] = key.split("-").map(Number);
    return `${MONTH_NAMES[m - 1]} ${y}`;
  }
  const [y, m, d] = key.split("-").map(Number);
  return multiYear ? `${d} ${MONTH_NAMES[m - 1]} ’${String(y).slice(2)}` : `${d} ${MONTH_NAMES[m - 1]}`;
}

/** Every bucket key from `from` to `to` inclusive, in order. */
export function enumerateBuckets(from: string, to: string, granularity: ChartGranularity): string[] {
  const keys: string[] = [];
  if (granularity === "year") {
    const start = Number(from.slice(0, 4));
    const end = Number(to.slice(0, 4));
    for (let y = start; y <= end; y++) keys.push(String(y));
    return keys;
  }
  if (granularity === "month") {
    let [y, m] = from.slice(0, 7).split("-").map(Number);
    const [endY, endM] = to.slice(0, 7).split("-").map(Number);
    while (y < endY || (y === endY && m <= endM)) {
      keys.push(`${y}-${String(m).padStart(2, "0")}`);
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return keys;
  }
  const end = bucketKey(to, "week");
  let cursor = parseDate(bucketKey(from, "week"));
  while (toKey(cursor) <= end) {
    keys.push(toKey(cursor));
    cursor = new Date(cursor.getTime() + 7 * MS_PER_DAY);
  }
  return keys;
}

export interface FlowBucketRow {
  bucket: string;
  earnedCents: number;
  livingCents: number;
  mortgageCents: number;
  /** Card repayments paid from bank accounts (internal debits). */
  cardCents: number;
  nonOperatingNetCents: number;
}

export interface FlowSeriesPoint extends FlowBucketRow {
  label: string;
  /** Operating surplus for the bucket: earned − living. */
  netCents: number;
  // Legacy aliases kept for existing chart consumers.
  month: string;
  incomeCents: number;
  spendNetCents: number;
}

/**
 * Expand sparse bucket rows into a continuous series across [from, to],
 * zero-filling missing buckets so line charts have an unbroken axis.
 */
export function fillFlowSeries(
  rows: FlowBucketRow[],
  from: string,
  to: string,
  granularity: ChartGranularity,
): FlowSeriesPoint[] {
  const byBucket = new Map(rows.map((r) => [r.bucket, r]));
  const multiYear = from.slice(0, 4) !== to.slice(0, 4);
  return enumerateBuckets(from, to, granularity).map((bucket) => {
    const r = byBucket.get(bucket);
    const earned = r?.earnedCents ?? 0;
    const living = r?.livingCents ?? 0;
    return {
      bucket,
      label: bucketLabel(bucket, granularity, multiYear),
      earnedCents: earned,
      livingCents: living,
      mortgageCents: r?.mortgageCents ?? 0,
      cardCents: r?.cardCents ?? 0,
      nonOperatingNetCents: r?.nonOperatingNetCents ?? 0,
      netCents: earned - living,
      month: bucket,
      incomeCents: earned,
      spendNetCents: living,
    };
  });
}

// ---------------------------------------------------------------------------
// Chart series selection (`series` URL param)
// ---------------------------------------------------------------------------

export const CHART_SERIES = ["earned", "living", "mortgage", "card", "nonop", "netflow"] as const;
export type ChartSeriesKey = (typeof CHART_SERIES)[number];

export const CHART_SERIES_LABELS: Record<ChartSeriesKey, string> = {
  earned: "Earned",
  living: "Living",
  mortgage: "Mortgage",
  card: "Card payments",
  nonop: "Non-op net",
  netflow: "Net cash flow",
};

/** Non-operating is excluded from the chart by default. */
export const DEFAULT_CHART_SERIES: ChartSeriesKey[] = ["earned", "living", "mortgage", "card"];

function isChartSeriesKey(value: string): value is ChartSeriesKey {
  return (CHART_SERIES as readonly string[]).includes(value);
}

/**
 * Parse the `series` param. Absent or entirely invalid means the defaults;
 * a valid list is returned in canonical order (an explicit empty selection
 * is preserved as an empty list).
 */
export function parseSeriesParam(value: string | string[] | undefined): ChartSeriesKey[] {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined) return [...DEFAULT_CHART_SERIES];
  if (raw.trim() === "") return [];
  const picked = new Set(raw.split(",").map((s) => s.trim()).filter(isChartSeriesKey));
  if (picked.size === 0) return [...DEFAULT_CHART_SERIES];
  return CHART_SERIES.filter((k) => picked.has(k));
}

/** Serialise a selection; null means "omit the param" (defaults). */
export function serializeSeriesParam(series: ChartSeriesKey[]): string | null {
  const ordered = CHART_SERIES.filter((k) => series.includes(k));
  const isDefault =
    ordered.length === DEFAULT_CHART_SERIES.length && ordered.every((k, i) => k === DEFAULT_CHART_SERIES[i]);
  return isDefault ? null : ordered.join(",");
}

/** Operating mode forces the non-operating and card-payment series off. */
export function effectiveSeries(series: ChartSeriesKey[], operating: boolean): ChartSeriesKey[] {
  return operating ? series.filter((k) => k !== "nonop" && k !== "card") : series;
}

/**
 * Net cash flow for a bucket, over the selected component series only:
 * earned − living − mortgage − card payments + non-op net, omitting any
 * component that is not selected. The netflow key itself is ignored.
 */
export function netCashFlowCents(
  point: Pick<FlowBucketRow, "earnedCents" | "livingCents" | "mortgageCents" | "cardCents" | "nonOperatingNetCents">,
  selected: ChartSeriesKey[],
): number {
  let total = 0;
  if (selected.includes("earned")) total += point.earnedCents;
  if (selected.includes("living")) total -= point.livingCents;
  if (selected.includes("mortgage")) total -= point.mortgageCents;
  if (selected.includes("card")) total -= point.cardCents;
  if (selected.includes("nonop")) total += point.nonOperatingNetCents;
  return total;
}
