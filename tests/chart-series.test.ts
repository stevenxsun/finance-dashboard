import { describe, expect, it } from "vitest";
import {
  bucketKey,
  bucketLabel,
  chartGranularity,
  effectiveSeries,
  enumerateBuckets,
  fillFlowSeries,
  netCashFlowCents,
  parseSeriesParam,
  serializeSeriesParam,
  spanMonths,
  DEFAULT_CHART_SERIES,
} from "@/lib/chart-series";

describe("chartGranularity", () => {
  it("uses yearly points for all time (2011–2026)", () => {
    expect(chartGranularity("2011-08-26", "2026-11-14")).toBe("year");
  });

  it("uses monthly points for a single year", () => {
    expect(chartGranularity("2025-01-01", "2025-12-31")).toBe("month");
  });

  it("uses weekly points for a quarter", () => {
    expect(chartGranularity("2025-01-01", "2025-03-31")).toBe("week");
    expect(chartGranularity("2025-01-01", "2025-03-15")).toBe("week");
    expect(chartGranularity("2025-06-01", "2025-06-30")).toBe("week");
  });

  it("respects the 36-month boundary", () => {
    expect(spanMonths("2022-01-01", "2025-01-01")).toBe(36);
    expect(chartGranularity("2022-01-01", "2024-12-31")).toBe("month"); // just under 36
    expect(chartGranularity("2020-01-01", "2023-01-01")).toBe("month"); // exactly 36
    expect(chartGranularity("2020-01-01", "2023-01-15")).toBe("year"); // over 36
    expect(chartGranularity("2022-01-01", "2025-02-01")).toBe("year");
  });

  it("respects the 3-month boundary", () => {
    expect(spanMonths("2025-01-01", "2025-04-01")).toBe(3);
    expect(chartGranularity("2025-01-01", "2025-04-01")).toBe("month"); // exactly 3
    expect(chartGranularity("2025-01-01", "2025-03-31")).toBe("week"); // just under 3
  });
});

describe("bucketKey / bucketLabel", () => {
  it("keys years and months directly", () => {
    expect(bucketKey("2025-03-17", "year")).toBe("2025");
    expect(bucketKey("2025-03-17", "month")).toBe("2025-03");
  });

  it("keys weeks by their Monday (ISO)", () => {
    // 2025-03-05 is a Wednesday; its Monday is 2025-03-03.
    expect(bucketKey("2025-03-05", "week")).toBe("2025-03-03");
    // Sunday belongs to the week that started the previous Monday.
    expect(bucketKey("2025-03-09", "week")).toBe("2025-03-03");
    expect(bucketKey("2025-03-10", "week")).toBe("2025-03-10");
  });

  it("labels buckets for the axis", () => {
    expect(bucketLabel("2015", "year")).toBe("2015");
    expect(bucketLabel("2025-01", "month")).toBe("Jan 2025");
    expect(bucketLabel("2025-03-03", "week")).toBe("3 Mar");
    expect(bucketLabel("2025-03-03", "week", true)).toBe("3 Mar ’25");
  });
});

describe("enumerateBuckets / fillFlowSeries", () => {
  it("enumerates years, months and weeks inclusively", () => {
    expect(enumerateBuckets("2019-06-01", "2021-02-01", "year")).toEqual(["2019", "2020", "2021"]);
    expect(enumerateBuckets("2024-11-15", "2025-02-01", "month")).toEqual([
      "2024-11",
      "2024-12",
      "2025-01",
      "2025-02",
    ]);
    expect(enumerateBuckets("2025-03-05", "2025-03-20", "week")).toEqual([
      "2025-03-03",
      "2025-03-10",
      "2025-03-17",
    ]);
  });

  it("zero-fills gaps and computes surplus per bucket", () => {
    const points = fillFlowSeries(
      [
        { bucket: "2025-01", earnedCents: 1000, livingCents: 400, mortgageCents: 250, cardCents: 300, nonOperatingNetCents: -50 },
        { bucket: "2025-03", earnedCents: 0, livingCents: 100, mortgageCents: 0, cardCents: 0, nonOperatingNetCents: 0 },
      ],
      "2025-01-01",
      "2025-03-31",
      "month",
    );
    expect(points.map((p) => p.bucket)).toEqual(["2025-01", "2025-02", "2025-03"]);
    expect(points.map((p) => p.label)).toEqual(["Jan 2025", "Feb 2025", "Mar 2025"]);
    expect(points[0].netCents).toBe(600);
    expect(points[0].mortgageCents).toBe(250);
    expect(points[1].earnedCents).toBe(0);
    expect(points[1].netCents).toBe(0);
    expect(points[2].netCents).toBe(-100);
  });

  it("labels yearly all-time points by year", () => {
    const points = fillFlowSeries([], "2011-08-26", "2013-01-01", "year");
    expect(points.map((p) => p.label)).toEqual(["2011", "2012", "2013"]);
  });
});

describe("series param", () => {
  it("defaults to earned+living+mortgage (non-op off)", () => {
    expect(parseSeriesParam(undefined)).toEqual(DEFAULT_CHART_SERIES);
    expect(parseSeriesParam("bogus")).toEqual(DEFAULT_CHART_SERIES);
    expect(DEFAULT_CHART_SERIES).not.toContain("nonop");
  });

  it("parses valid lists into canonical order and dedupes", () => {
    expect(parseSeriesParam("nonop,earned")).toEqual(["earned", "nonop"]);
    expect(parseSeriesParam("mortgage,mortgage,living")).toEqual(["living", "mortgage"]);
    expect(parseSeriesParam(["earned,nonop"])).toEqual(["earned", "nonop"]);
    expect(parseSeriesParam("")).toEqual([]);
  });

  it("serialises defaults as absent and round-trips others", () => {
    expect(serializeSeriesParam(DEFAULT_CHART_SERIES)).toBeNull();
    expect(serializeSeriesParam(["mortgage", "earned", "living", "card"])).toBeNull(); // same set, canonicalised
    expect(serializeSeriesParam(["earned", "living", "mortgage", "nonop"])).toBe("earned,living,mortgage,nonop");
    expect(serializeSeriesParam(["earned"])).toBe("earned");
    expect(parseSeriesParam(serializeSeriesParam(["earned", "nonop"]) ?? undefined)).toEqual(["earned", "nonop"]);
  });

  it("operating mode forces non-op off without mutating the selection", () => {
    const selected = parseSeriesParam("earned,living,mortgage,card,nonop");
    expect(effectiveSeries(selected, true)).toEqual(["earned", "living", "mortgage"]);
    expect(effectiveSeries(selected, false)).toEqual(selected);
  });
});

describe("netCashFlowCents", () => {
  const point = {
    earnedCents: 1000,
    livingCents: 400,
    mortgageCents: 250,
    cardCents: 300,
    nonOperatingNetCents: -50,
  };
  it("sums selected components with their signs", () => {
    expect(netCashFlowCents(point, ["earned", "living", "mortgage", "card", "nonop", "netflow"])).toBe(
      1000 - 400 - 250 - 300 - 50,
    );
  });
  it("omits unselected components", () => {
    expect(netCashFlowCents(point, ["earned", "living", "netflow"])).toBe(600);
    expect(netCashFlowCents(point, ["netflow"])).toBe(0);
    expect(netCashFlowCents(point, [])).toBe(0);
  });
});
