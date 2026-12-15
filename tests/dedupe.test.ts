import { describe, expect, it } from "vitest";
import { assignSourceHashes } from "@/lib/hash";

/**
 * Dedupe contract: re-importing the same file produces the same source
 * hashes, so every row is recognised as a duplicate; a genuinely new row
 * (different amount) produces a new hash.
 */
describe("dedupe via source hashes", () => {
  const fileRows = [
    { accountSlug: "offset", date: "2025-03-01", amountCents: 1000, isDebit: true, description: "Fake Shop", balanceCents: 9000 },
    { accountSlug: "offset", date: "2025-03-01", amountCents: 1000, isDebit: true, description: "Fake Shop", balanceCents: 9000 },
  ];

  it("re-import of the same file is fully duplicate", () => {
    const first = assignSourceHashes(fileRows).map((r) => r.sourceHash);
    const second = assignSourceHashes(fileRows).map((r) => r.sourceHash);
    const existing = new Set(first);
    expect(second.every((h) => existing.has(h))).toBe(true);
  });

  it("identical rows within one file remain distinct transactions", () => {
    const hashes = assignSourceHashes(fileRows).map((r) => r.sourceHash);
    expect(new Set(hashes).size).toBe(2);
  });

  it("a changed amount is treated as new", () => {
    const existing = new Set(assignSourceHashes(fileRows).map((r) => r.sourceHash));
    const changed = assignSourceHashes([{ ...fileRows[0], amountCents: 1001 }]).map((r) => r.sourceHash);
    expect(existing.has(changed[0])).toBe(false);
  });
});
