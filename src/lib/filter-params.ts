import type { Filters } from "./queries";

export function parseFilters(searchParams: Record<string, string | string[] | undefined>): Filters & {
  account: string;
  operating: boolean;
} {
  const get = (key: string) => {
    const v = searchParams[key];
    return Array.isArray(v) ? v[0] : v;
  };
  const dateOk = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const account = get("account") ?? "all";
  return {
    from: dateOk(get("from")),
    to: dateOk(get("to")),
    accountSlug: account,
    account,
    operatingOnly: get("operating") === "1",
    operating: get("operating") === "1",
  };
}
