import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodeSeedData, modeCategoryByMerchant } from "@/lib/seed-decode";
import { merchantKey } from "@/lib/merchant";

function buildSeedFile(cols: unknown[][]): string {
  const b64 = deflateSync(Buffer.from(JSON.stringify(cols))).toString("base64");
  return `window.FINANCE_DATA_B64 = "${b64}";`;
}

describe("decodeSeedData", () => {
  it("decodes columnar payload into rows", () => {
    const file = buildSeedFile([
      [0, 1],
      ["2025-01-02", "2025-01-03"],
      ["FAKE GROCER ONE", "FAKE PAYROLL"],
      ["Fake Grocer", "Fake Payroll"],
      ["Groceries & Supermarkets", "Employment Income"],
      [1, 0],
      [42.5, 1000],
      [900.25, 1900.25],
    ]);
    const rows = decodeSeedData(file);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ accountSlug: "credit-card", isDebit: true, amountCents: 4250, balanceCents: 90025 });
    expect(rows[1]).toMatchObject({ accountSlug: "offset", isDebit: false, amountCents: 100000 });
  });

  it("throws when payload missing", () => {
    expect(() => decodeSeedData("no payload here")).toThrow();
  });
});

describe("modeCategoryByMerchant", () => {
  it("picks the most common category per merchant", () => {
    const rows = [
      { accountSlug: "offset", merchant: "Fake Grocer", category: "Groceries & Supermarkets" },
      { accountSlug: "offset", merchant: "Fake Grocer", category: "Groceries & Supermarkets" },
      { accountSlug: "offset", merchant: "Fake Grocer", category: "Other" },
    ];
    const modes = modeCategoryByMerchant(rows, merchantKey);
    expect(modes.get("offset|FAKE GROCER")).toBe("Groceries & Supermarkets");
  });
});
