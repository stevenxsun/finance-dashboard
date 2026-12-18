import { type NextRequest } from "next/server";
import { apiError } from "@/lib/api-helpers";
import { parseFlowTypeParam } from "@/lib/flow-types";
import { listTransactions } from "@/lib/queries";
import { parseSortDirection } from "@/lib/statement-order";

function csvCell(value: string | number | boolean): string {
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: NextRequest) {
  try {
    const p = request.nextUrl.searchParams;
    const { rows } = await listTransactions({
      from: p.get("from") ?? undefined,
      to: p.get("to") ?? undefined,
      accountSlug: p.get("account") ?? undefined,
      operatingOnly: p.get("operating") === "1",
      flowType: parseFlowTypeParam(p.get("flow") ?? undefined),
      search: p.get("q") ?? undefined,
      categoryId: p.get("category") ?? undefined,
      merchant: p.get("merchant") ?? undefined,
      type: p.get("type") === "debit" || p.get("type") === "credit" ? (p.get("type") as "debit" | "credit") : undefined,
      editedOnly: p.get("edited") === "1",
      page: 1,
      pageSize: 10000,
      sortDirection: parseSortDirection(p.get("sort")),
    });
    const header = "date,account,description,merchant,category,flow_type,original_category,type,amount,balance,balance_after,edited";
    const lines = rows.map((r) =>
      [
        r.date,
        r.accountName,
        r.description,
        r.merchant,
        r.categoryName,
        r.flowType,
        r.originalCategoryName,
        r.isDebit ? "debit" : "credit",
        (r.amountCents / 100).toFixed(2),
        r.balanceCents === null ? "" : (r.balanceCents / 100).toFixed(2),
        r.balanceAfterCents === null ? "" : (r.balanceAfterCents / 100).toFixed(2),
        r.categoryId !== r.originalCategoryId ? "yes" : "no",
      ]
        .map(csvCell)
        .join(","),
    );
    return new Response([header, ...lines].join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="transactions.csv"',
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
