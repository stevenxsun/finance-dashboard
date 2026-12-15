import { describe, expect, it } from "vitest";
import { parseCsvStatement } from "@/lib/parsers/csv";

describe("csv-offset parser", () => {
  const csv = [
    "date,statement,description,category,debit,credit,balance",
    "2025-03-01,Mar 2025,EFTPOS Fake Grocer,Groceries & Supermarkets,55.20,,1000.00",
    "2025-03-02,Mar 2025,Fake Payroll,Employment Income,,2500.00,3500.00",
  ].join("\n");

  it("detects format and parses debit/credit", () => {
    const result = parseCsvStatement(csv);
    expect(result.format).toBe("csv-offset");
    expect(result.detectedAccount).toBe("offset");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ isDebit: true, amountCents: 5520, balanceCents: 100000, merchant: "FAKE GROCER" });
    expect(result.rows[1]).toMatchObject({ isDebit: false, amountCents: 250000 });
  });
});

describe("csv-cc parser", () => {
  const csv = [
    "date,processedDate,statement,card,description,category,type,amount,balance",
    "2025-03-05,2025-03-06,Mar 2025,0000,VISA DEBIT Fake Books,Entertainment,debit,30.00,500.00",
    "2025-03-07,2025-03-08,Mar 2025,0000,Payment received,Card Repayment (Internal),credit,200.00,300.00",
  ].join("\n");

  it("detects format and parses type", () => {
    const result = parseCsvStatement(csv);
    expect(result.format).toBe("csv-cc");
    expect(result.detectedAccount).toBe("credit-card");
    expect(result.rows[0]).toMatchObject({ isDebit: true, amountCents: 3000 });
    expect(result.rows[1]).toMatchObject({ isDebit: false, amountCents: 20000, csvCategory: "Card Repayment (Internal)" });
  });
});

describe("csv-generic parser", () => {
  const csv = [
    "Transaction Date,Description,Amount,Balance",
    "05/03/2025,Fake Cafe,-12.50,987.50",
    "06/03/2025,Fake Refund,12.50,1000.00",
  ].join("\n");

  it("maps headers, DD/MM/YYYY dates and signed amounts", () => {
    const result = parseCsvStatement(csv);
    expect(result.format).toBe("csv-generic");
    expect(result.rows[0]).toMatchObject({ date: "2025-03-05", isDebit: true, amountCents: 1250 });
    expect(result.rows[1]).toMatchObject({ date: "2025-03-06", isDebit: false, amountCents: 1250 });
  });

  it("warns on unrecognised headers", () => {
    const result = parseCsvStatement("foo,bar\n1,2");
    expect(result.rows).toHaveLength(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});

describe("account override", () => {
  it("applies the override account", () => {
    const csv = "date,statement,description,category,debit,credit,balance\n2025-03-01,X,Fake Shop,,10.00,,90.00";
    const result = parseCsvStatement(csv, "credit-card");
    expect(result.rows[0].accountSlug).toBe("credit-card");
  });
});
