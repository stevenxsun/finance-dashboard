import { describe, expect, it } from "vitest";
import { resolveAccountsPeriod } from "../src/lib/accounts-period";

// Synthetic ranges: one long-lived account plus older cards whose
// activity ends years before the long-lived account's latest date.
const ranges = [
  { minDate: "2014-03-05", maxDate: "2026-09-30" },
  { minDate: "2016-01-12", maxDate: "2026-10-15" },
  { minDate: "2012-05-20", maxDate: "2017-06-30" },
  { minDate: "2015-02-01", maxDate: "2019-11-30" },
];

describe("resolveAccountsPeriod", () => {
  it("All time spans the full data range, including pre-2019 cards", () => {
    const p = resolveAccountsPeriod({}, ranges);
    expect(p.from).toBe("2012-05-20");
    expect(p.to).toBe("2026-10-15");
    expect(p.isAllTime).toBe(true);
    expect(p.label).toBe("All time (2012-05-20 to 2026-10-15)");
  });

  it("explicit shared-filter bounds win over the data range", () => {
    const p = resolveAccountsPeriod({ from: "2025-01-01", to: "2025-12-31" }, ranges);
    expect(p.from).toBe("2025-01-01");
    expect(p.to).toBe("2025-12-31");
    expect(p.isAllTime).toBe(false);
    expect(p.label).toBe("2025-01-01 to 2025-12-31 (shared filters above)");
  });

  it("a single missing bound falls back to the data edge on that side only", () => {
    expect(resolveAccountsPeriod({ from: "2020-01-01" }, ranges).to).toBe("2026-10-15");
    expect(resolveAccountsPeriod({ to: "2020-12-31" }, ranges).from).toBe("2012-05-20");
  });

  it("ignores accounts with no transactions yet", () => {
    const p = resolveAccountsPeriod({}, [...ranges, { minDate: null, maxDate: null }]);
    expect(p.from).toBe("2012-05-20");
    expect(p.to).toBe("2026-10-15");
  });

  it("falls back to a wide window when there is no data at all", () => {
    const p = resolveAccountsPeriod({}, []);
    expect(p.from).toBe("1900-01-01");
    expect(p.to).toBe("9999-12-31");
    expect(p.isAllTime).toBe(true);
  });
});
