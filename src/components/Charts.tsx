"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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

export function MonthlyChart({ data }: { data: MonthlyPoint[] }) {
  const chartData = data.map((d) => ({
    month: d.month,
    Income: d.incomeCents / 100,
    Spend: d.spendNetCents / 100,
    Net: d.netCents / 100,
  }));
  if (chartData.length === 0) return <p className="text-sm text-neutral-500">No data for this period.</p>;
  return (
    <div className="h-80 w-full">
      <ResponsiveContainer>
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
          <Tooltip formatter={(value) => formatMoney(Math.round(Number(value) * 100))} />
          <Bar dataKey="Income" fill="#16a34a" />
          <Bar dataKey="Spend" fill="#dc2626" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TrendLine({ data }: { data: MonthlyPoint[] }) {
  const chartData = data.map((d) => ({
    month: d.month,
    Spend: d.spendNetCents / 100,
    Income: d.incomeCents / 100,
    Net: d.netCents / 100,
  }));
  if (chartData.length === 0) return <p className="text-sm text-neutral-500">No data for this selection.</p>;
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
          <Tooltip formatter={(value) => formatMoney(Math.round(Number(value) * 100))} />
          <Line type="monotone" dataKey="Spend" stroke="#dc2626" dot={false} />
          <Line type="monotone" dataKey="Income" stroke="#16a34a" dot={false} />
          <Line type="monotone" dataKey="Net" stroke="#2563eb" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function CategoryPie({ data }: { data: CategoryTotal[] }) {
  const slices = data
    .filter((d) => d.spendCents > 0)
    .slice(0, 12)
    .map((d) => ({ name: d.categoryName, value: d.spendCents / 100 }));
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
