import { describe, expect, it } from "vitest";
import {
  applySharedFilterChange,
  buildTabHref,
  extractSharedFilters,
  hasSharedParams,
  mergeForRestore,
  parseStoredFilters,
  serializeSharedFilters,
  sharedFiltersStorageValue,
  stripSharedFilters,
} from "@/lib/shared-filters";

const params = (qs: string) => new URLSearchParams(qs);

describe("extractSharedFilters", () => {
  it("extracts period, account and operating mode", () => {
    expect(extractSharedFilters(params("from=2025-01-01&to=2025-12-31&account=offset&operating=1"))).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
      account: "offset",
      operating: true,
    });
  });

  it("treats account=all and operating off as defaults", () => {
    expect(extractSharedFilters(params("account=all"))).toEqual({
      from: undefined,
      to: undefined,
      account: undefined,
      operating: undefined,
    });
  });

  it("drops invalid dates and malformed account slugs", () => {
    expect(extractSharedFilters(params("from=not-a-date&to=2025-13-99x&account=Joint Account!"))).toEqual({
      from: undefined,
      to: undefined,
      account: undefined,
      operating: undefined,
    });
    expect(extractSharedFilters(params("account=ALL"))).toEqual({
      from: undefined,
      to: undefined,
      account: undefined,
      operating: undefined,
    });
  });

  it("accepts any well-formed account slug, not just the original two", () => {
    for (const slug of ["28-degrees", "coles", "woolworths", "offset", "credit-card"]) {
      expect(extractSharedFilters(params(`account=${slug}`)).account).toBe(slug);
    }
  });
});

describe("buildTabHref", () => {
  it("preserves shared params across tabs", () => {
    const current = params("from=2025-01-01&to=2025-12-31&account=credit-card&operating=1");
    expect(buildTabHref("/trends", current)).toBe(
      "/trends?from=2025-01-01&to=2025-12-31&account=credit-card&operating=1",
    );
    expect(buildTabHref("/", current)).toBe("/?from=2025-01-01&to=2025-12-31&account=credit-card&operating=1");
  });

  it("drops page-specific params like pagination and search", () => {
    const current = params("account=offset&page=3&q=coffee&category=abc&edited=1&merchant=Woolworths");
    expect(buildTabHref("/accounts", current)).toBe("/accounts?account=offset");
  });

  it("carries newer account slugs across tabs", () => {
    const current = params("account=28-degrees&from=2025-01-01");
    expect(buildTabHref("/accounts", current)).toBe("/accounts?from=2025-01-01&account=28-degrees");
    expect(buildTabHref("/transactions", current)).toBe("/transactions?from=2025-01-01&account=28-degrees");
  });

  it("returns the bare path when no shared filters are set", () => {
    expect(buildTabHref("/transactions", params("page=2"))).toBe("/transactions");
    expect(buildTabHref("/transactions", params("account=all"))).toBe("/transactions");
  });

  it("carries the Overview chart series selection across tabs", () => {
    const current = params("account=offset&series=earned,nonop");
    expect(buildTabHref("/trends", current)).toBe("/trends?account=offset&series=earned%2Cnonop");
    expect(buildTabHref("/", current)).toBe("/?account=offset&series=earned%2Cnonop");
  });

  it("carries the transaction sort direction across tabs", () => {
    const current = params("account=offset&sort=asc&page=4");
    expect(buildTabHref("/transactions", current)).toBe("/transactions?account=offset&sort=asc");
    expect(buildTabHref("/accounts", current)).toBe("/accounts?account=offset&sort=asc");
  });
});

describe("mergeForRestore", () => {
  const stored = { from: "2024-01-01", to: "2024-12-31", account: "offset", operating: true };

  it("URL wins: returns null when the URL already carries shared params", () => {
    expect(mergeForRestore(params("from=2026-01-01"), stored)).toBeNull();
    expect(mergeForRestore(params("account=all"), stored)).toBeNull();
    expect(mergeForRestore(params("operating=1"), stored)).toBeNull();
  });

  it("applies stored filters when the URL has none", () => {
    const merged = mergeForRestore(params(""), stored);
    expect(merged?.toString()).toBe("from=2024-01-01&to=2024-12-31&account=offset&operating=1");
  });

  it("preserves page-specific params already in the URL", () => {
    const merged = mergeForRestore(params("q=rent&page=2"), stored);
    expect(merged?.get("q")).toBe("rent");
    expect(merged?.get("page")).toBe("2");
    expect(merged?.get("account")).toBe("offset");
  });

  it("returns null when nothing is stored", () => {
    expect(mergeForRestore(params(""), null)).toBeNull();
    expect(mergeForRestore(params(""), {})).toBeNull();
  });
});

describe("applySharedFilterChange", () => {
  it("changes period while preserving page-specific params and resetting pagination", () => {
    const next = applySharedFilterChange(params("q=rent&category=abc&page=3&account=offset"), {
      from: "2025-01-01",
      to: "2025-12-31",
    });
    expect(next.get("from")).toBe("2025-01-01");
    expect(next.get("to")).toBe("2025-12-31");
    expect(next.get("q")).toBe("rent");
    expect(next.get("category")).toBe("abc");
    expect(next.get("page")).toBeNull();
    expect(next.get("account")).toBe("offset");
  });

  it("clears the period for All time but keeps an explicit account key", () => {
    const next = applySharedFilterChange(params("from=2025-01-01&to=2025-12-31"), { from: null, to: null });
    expect(next.get("from")).toBeNull();
    expect(next.get("to")).toBeNull();
    expect(next.get("account")).toBe("all");
    expect(hasSharedParams(next)).toBe(true);
  });

  it("writes account=all explicitly so restore cannot fight the choice", () => {
    const next = applySharedFilterChange(params("account=offset&operating=1"), {
      account: "all",
      operating: false,
    });
    expect(next.get("account")).toBe("all");
    expect(next.get("operating")).toBeNull();
    expect(extractSharedFilters(next)).toEqual({
      from: undefined,
      to: undefined,
      account: undefined,
      operating: undefined,
    });
  });

  it("leaves unmentioned shared filters unchanged", () => {
    const next = applySharedFilterChange(params("from=2024-01-01&account=credit-card&operating=1"), {
      account: "offset",
    });
    expect(next.get("from")).toBe("2024-01-01");
    expect(next.get("operating")).toBe("1");
    expect(next.get("account")).toBe("offset");
  });
});

describe("stripSharedFilters", () => {
  it("removes shared filters, flow, series, sort, and pagination, keeps page-local search state", () => {
    const next = stripSharedFilters(
      params(
        "from=2025-01-01&account=offset&operating=1&flow=non_operating&series=earned,nonop&sort=asc&q=rent&category=cat-1&type=debit&edited=1&merchant=Cafe&page=2",
      ),
    );
    expect(next.toString()).toBe("q=rent&category=cat-1&type=debit&edited=1&merchant=Cafe");
  });

  it("leaves no shared keys, so a cleared storage cannot restore them", () => {
    const next = stripSharedFilters(params("account=all&to=2025-12-31&flow=earned_income&series=earned"));
    expect(hasSharedParams(next)).toBe(false);
    expect(next.has("flow")).toBe(false);
    expect(next.has("series")).toBe(false);
  });
});

describe("storage roundtrip", () => {
  it("serialises and parses back", () => {
    const value = sharedFiltersStorageValue({ from: "2025-01-01", account: "credit-card", operating: true });
    expect(parseStoredFilters(value)).toEqual({
      from: "2025-01-01",
      to: undefined,
      account: "credit-card",
      operating: true,
    });
  });

  it("empty filters clear the storage entry (reset)", () => {
    expect(sharedFiltersStorageValue({})).toBeNull();
    expect(sharedFiltersStorageValue(extractSharedFilters(params("account=all")))).toBeNull();
  });

  it("rejects invalid stored payloads", () => {
    expect(parseStoredFilters(null)).toBeNull();
    expect(parseStoredFilters("not json")).toBeNull();
    expect(parseStoredFilters(JSON.stringify({ account: "Not A Slug", from: "nope" }))).toBeNull();
  });

  it("restores a stored newer account slug", () => {
    const value = sharedFiltersStorageValue({ account: "woolworths" });
    expect(parseStoredFilters(value)).toEqual({
      from: undefined,
      to: undefined,
      account: "woolworths",
      operating: undefined,
    });
    const merged = mergeForRestore(params(""), parseStoredFilters(value));
    expect(merged?.get("account")).toBe("woolworths");
  });

  it("serializeSharedFilters omits defaults", () => {
    expect(serializeSharedFilters({ account: "offset" })).toEqual({ account: "offset" });
    expect(serializeSharedFilters({})).toEqual({});
  });

  it("hasSharedParams detects raw key presence", () => {
    expect(hasSharedParams(params("account=all"))).toBe(true);
    expect(hasSharedParams(params("page=1"))).toBe(false);
  });
});
