import { describe, expect, it } from "vitest";
import { parsePdfText } from "@/lib/parsers/pdf";

describe("parsePdfText", () => {
  const text = [
    "ANZ Statement",
    "12 Jan 2025 EFTPOS FAKE GROCER 55.20 1,000.00",
    "13 Jan 2025 FAKE PAYROLL 2,500.00 CR 3,500.00",
    "14 Jan 2025 BROKEN LINE WITHOUT AMOUNT",
    "Page 1 of 2",
  ].join("\n");

  it("parses ANZ-style lines with amount and balance", () => {
    const result = parsePdfText(text);
    expect(result.format).toBe("pdf");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ date: "2025-01-12", amountCents: 5520, balanceCents: 100000, isDebit: true });
    expect(result.rows[1]).toMatchObject({ date: "2025-01-13", amountCents: 250000, isDebit: false });
  });

  it("reports unparseable transaction-like lines as warnings", () => {
    const result = parsePdfText(text);
    expect(result.warnings.some((w) => w.includes("BROKEN LINE"))).toBe(true);
  });

  it("parses DD/MM/YYYY lines with negative amounts", () => {
    const result = parsePdfText("05/03/2025 FAKE CAFE -12.50");
    expect(result.rows[0]).toMatchObject({ date: "2025-03-05", amountCents: 1250, isDebit: false });
  });
});
