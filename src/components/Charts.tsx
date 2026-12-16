"use client";

import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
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
import type { CategoryTotal, MonthlyPoint } from "@/lib/queries";

const COLORS = ["#2563eb", "#16a34a", "#dc2626", "#9333ea", "#ea580c", "#0891b2", "#ca8a04", "#db2777", "#4d7c0f", "#475569", "#7c3aed", "#0f766e"];

const moneyTick = (v: number) => `$${Math.round(v / 1000)}k`;
const moneyTooltip = (value: unknown) => formatMoney(Math.round(Number(value) * 100));

/** Earned vs living bars per month, with non-operating net as a line. */
export function FlowMonthlyChart({ data, showNonOperating = true }: { data: MonthlyPoint[]; showNonOperating?: boolean }) {
  const chartData = data.map((d) => ({
    month: d.month,
    Earned: d.earnedCents / 100,
    Living: d.livingCents / 100,
    "Non-op net": d.nonOperatingNetCents / 100,
  }));
  if (chartData.length === 0) return <p className="text-sm text-neutral-500">No data for this period.</p>;
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer>
        <ComposedChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={moneyTick} />
          <Tooltip formatter={moneyTooltip} />
          <Legend />
          <Bar dataKey="Earned" fill="#16a34a" />
          <Bar dataKey="Living" fill="#dc2626" />
          {showNonOperating && (
            <Line type="monotone" dataKey="Non-op net" stroke="#9333ea" strokeWidth={2} dot={{ r: 2 }} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendLine({ data }: { data: MonthlyPoint[] }) {
  const chartData = data.map((d) => ({
    month: d.month,
    Earned: d.earnedCents / 100,
    Living: d.livingCents / 100,
    "Non-op net": d.nonOperatingNetCents / 100,
    Surplus: d.netCents / 100,
  }));
  if (chartData.length === 0) return <p className="text-sm text-neutral-500">No data for this selection.</p>;
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={moneyTick} />
          <Tooltip formatter={moneyTooltip} />
          <Legend />
          <Line type="monotone" dataKey="Living" stroke="#dc2626" dot={false} />
          <Line type="monotone" dataKey="Earned" stroke="#16a34a" dot={false} />
          <Line type="monotone" dataKey="Non-op net" stroke="#9333ea" dot={false} />
          <Line type="monotone" dataKey="Surplus" stroke="#2563eb" dot={false} />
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
  if (slices.length === 0) return <p className="text-sm text-neutral-500">No spend in this period.</p>;
  return (
    <div className="h-80 w-full">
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
