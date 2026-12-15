import { describe, expect, it } from "vitest";
import { assignSourceHashes, sourceHash } from "@/lib/hash";

const base = {
  accountSlug: "offset",
  date: "2025-02-01",
  amountCents: 1234,
  isDebit: true,
  description: "Fake  Shop   Purchase",
  balanceCents: 50000,
};

describe("sourceHash", () => {
  it("is deterministic and normalizes description whitespace/case", () => {
    const a = sourceHash({ ...base, occurrenceIndex: 0 });
    const b = sourceHash({ ...base, description: "FAKE SHOP PURCHASE", occurrenceIndex: 0 });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs by occurrence index", () => {
    expect(sourceHash({ ...base, occurrenceIndex: 0 })).not.toBe(sourceHash({ ...base, occurrenceIndex: 1 }));
  });

  it("treats null balance as empty segment", () => {
    const a = sourceHash({ ...base, balanceCents: null, occurrenceIndex: 0 });
    const b = sourceHash({ ...base, balanceCents: 0, occurrenceIndex: 0 });
    expect(a).not.toBe(b);
  });
});

describe("assignSourceHashes", () => {
  it("counts identical keys within a file in order, stable across re-runs", () => {
    const rows = [base, { ...base }, { ...base, amountCents: 999 }];
    const first = assignSourceHashes(rows);
    const second = assignSourceHashes(rows);
    expect(first.map((r) => r.sourceHash)).toEqual(second.map((r) => r.sourceHash));
    expect(first[0].occurrenceIndex).toBe(0);
    expect(first[1].occurrenceIndex).toBe(1);
    expect(first[0].sourceHash).not.toBe(first[1].sourceHash);
    expect(first[2].occurrenceIndex).toBe(0);
  });
});
