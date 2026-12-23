"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMoney } from "@/lib/format";
import {
  CHART_SERIES,
  CHART_SERIES_LABELS,
  effectiveSeries,
  netCashFlowCents,
  serializeSeriesParam,
  type ChartGranularity,
  type ChartSeriesKey,
} from "@/lib/chart-series";
import type { CategoryTotal, MonthlyPoint } from "@/lib/queries";

const COLORS = ["#2563eb", "#16a34a", "#dc2626", "#9333ea", "#ea580c", "#0891b2", "#ca8a04", "#db2777", "#4d7c0f", "#475569", "#7c3aed", "#0f766e"];

const SERIES_STYLE: Record<ChartSeriesKey, { name: string; stroke: string; strokeWidth?: number }> = {
  earned: { name: "Earned", stroke: "#16a34a" },
  living: { name: "Living", stroke: "#dc2626" },
  mortgage: { name: "Mortgage", stroke: "#d97706" },
  card: { name: "Card payments", stroke: "#0284c7" },
  nonop: { name: "Non-op net", stroke: "#9333ea" },
  netflow: { name: "Net cash flow", stroke: "#64748b", strokeWidth: 3 },
};

const moneyTick = (v: number) => `$${Math.round(v / 1000)}k`;
const moneyTooltip = (value: unknown) => formatMoney(Math.round(Number(value) * 100));

function seriesValue(key: ChartSeriesKey, d: MonthlyPoint, active: ChartSeriesKey[]): number {
  switch (key) {
    case "earned":
      return d.earnedCents / 100;
    case "living":
      return d.livingCents / 100;
    case "mortgage":
      return d.mortgageCents / 100;
    case "card":
      return d.cardCents / 100;
    case "nonop":
      return d.nonOperatingNetCents / 100;
    case "netflow":
      return netCashFlowCents(d, active) / 100;
  }
}

/**
 * Overview flow chart: one line per selected series. Series toggles write
 * the `series` URL param (omitted when back at the defaults), so the
 * selection survives tab switches and back/forward navigation. Operating
 * mode forces the non-operating series off.
 */
export function OverviewFlowChart({
  data,
  series,
  operating = false,
  granularity = "month",
}: {
  data: MonthlyPoint[];
  series: ChartSeriesKey[];
  operating?: boolean;
  granularity?: ChartGranularity;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const active = effectiveSeries(series, operating);

  function toggle(key: ChartSeriesKey) {
    if (operating && (key === "nonop" || key === "card")) return;
    const next = series.includes(key) ? series.filter((k) => k !== key) : [...series, key];
    const params = new URLSearchParams(searchParams.toString());
    const serialized = serializeSeriesParam(next);
    if (serialized === null) params.delete("series");
    else params.set("series", serialized);
    const qs = params.toString();
    router.replace(qs ? `/?${qs}` : "/", { scroll: false });
  }

  const chartData = data.map((d) => {
    const point: Record<string, string | number> = { label: d.label };
    for (const key of active) point[SERIES_STYLE[key].name] = seriesValue(key, d, active);
    return point;
  });
  const showDots = granularity === "year";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart series">
        {CHART_SERIES.map((key) => {
          const on = active.includes(key);
          const forcedOff = operating && (key === "nonop" || key === "card");
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              disabled={forcedOff}
              onClick={() => toggle(key)}
              title={forcedOff ? "Excluded by the Operating filter" : undefined}
              className={`rounded-full border px-2.5 py-1 text-xs ${
                on
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                  : "border-neutral-300 text-neutral-500 dark:text-neutral-400 dark:border-neutral-700"
              } ${forcedOff ? "cursor-not-allowed opacity-50" : ""}`}
            >
              <span
                aria-hidden="true"
                className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle"
                style={{ backgroundColor: SERIES_STYLE[key].stroke }}
              />
              {CHART_SERIES_LABELS[key]}
            </button>
          );
        })}
        {operating && <span className="text-xs text-neutral-500 dark:text-neutral-400">Non-op and card payments excluded by Operating filter</span>}
      </div>
      {chartData.length === 0 ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">No data for this period.</p>
      ) : active.length === 0 ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">All series are off — toggle one on to see the chart.</p>
      ) : (
        <div className="h-80 w-full" role="img" aria-label={`Line chart of ${active.map((k) => CHART_SERIES_LABELS[k]).join(", ")} over ${chartData.length} periods. Values are in the summary blocks above.`}>
          <ResponsiveContainer>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={{ stroke: 'currentColor' }} axisLine={{ stroke: 'currentColor' }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={{ stroke: 'currentColor' }} axisLine={{ stroke: 'currentColor' }} tickFormatter={moneyTick} />
              <Tooltip formatter={moneyTooltip} />
              <Legend />
              {active.map((key) => (
                <Line
                  key={key}
                  type="monotone"
                  dataKey={SERIES_STYLE[key].name}
                  stroke={SERIES_STYLE[key].stroke}
                  strokeWidth={SERIES_STYLE[key].strokeWidth ?? 2}
                  dot={showDots ? { r: 3 } : false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function TrendLine({
  data,
  granularity = "month",
}: {
  data: MonthlyPoint[];
  granularity?: ChartGranularity;
}) {
  const chartData = data.map((d) => ({
    label: d.label,
    Earned: d.earnedCents / 100,
    Living: d.livingCents / 100,
    Mortgage: d.mortgageCents / 100,
    "Non-op net": d.nonOperatingNetCents / 100,
    Surplus: d.netCents / 100,
  }));
  if (chartData.length === 0) return <p className="text-sm text-neutral-500 dark:text-neutral-400">No data for this selection.</p>;
  const showDots = granularity === "year";
  return (
    <div className="h-72 w-full" role="img" aria-label={`Line chart of earned income, living expenses, mortgage repayments, non-operating net and operating surplus over ${chartData.length} periods. Values are in the table below.`}>
      <ResponsiveContainer>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={{ stroke: 'currentColor' }} axisLine={{ stroke: 'currentColor' }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={{ stroke: 'currentColor' }} axisLine={{ stroke: 'currentColor' }} tickFormatter={moneyTick} />
          <Tooltip formatter={moneyTooltip} />
          <Legend />
          <Line type="monotone" dataKey="Living" stroke="#dc2626" dot={showDots ? { r: 3 } : false} />
          <Line type="monotone" dataKey="Earned" stroke="#16a34a" dot={showDots ? { r: 3 } : false} />
          <Line type="monotone" dataKey="Mortgage" stroke="#d97706" dot={showDots ? { r: 3 } : false} />
          <Line type="monotone" dataKey="Non-op net" stroke="#9333ea" dot={showDots ? { r: 3 } : false} />
          <Line type="monotone" dataKey="Surplus" stroke="#2563eb" dot={showDots ? { r: 3 } : false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryPie({ data }: { data: CategoryTotal[] }) {
  const slices = data
    .filter((d) => d.netCents > 0)
    .slice(0, 12)
    .map((d) => ({ name: d.categoryName, value: d.netCents / 100 }));
  if (slices.length === 0) return <p className="text-sm text-neutral-500 dark:text-neutral-400">No spend in this period.</p>;
  return (
    <div className="h-80 w-full" role="img" aria-label={`Pie chart of living spend by category: ${slices.map((d) => d.name).join(", ")}. Values are in the category list.`}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={slices} dataKey="value" nameKey="name" outerRadius={110} label={false}>
            {slices.map((_, i) => (
              <Cell key={i} fill={COLORS[i % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip formatter={(value, name) => [formatMoney(Math.round(Number(value) * 100)), name]} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
