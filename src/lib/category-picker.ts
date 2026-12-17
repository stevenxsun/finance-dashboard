import { FLOW_TYPES, type FlowType } from "./flow-types";

export interface PickerCategory {
  name: string;
  flowType?: FlowType;
}

export interface PickerGroup {
  flowType: FlowType | null;
  categories: PickerCategory[];
}

/** Case-insensitive substring filter; empty query returns everything. */
export function filterCategories(categories: PickerCategory[], query: string): PickerCategory[] {
  const q = query.trim().toLowerCase();
  if (!q) return categories;
  return categories.filter((c) => c.name.toLowerCase().includes(q));
}

/** Group by flow type in canonical flow order; categories without a
 * flow type (or when none have one) collapse into a single group. */
export function groupCategories(categories: PickerCategory[]): PickerGroup[] {
  if (categories.every((c) => !c.flowType)) {
    return categories.length ? [{ flowType: null, categories }] : [];
  }
  const groups: PickerGroup[] = [];
  for (const ft of FLOW_TYPES) {
    const inGroup = categories.filter((c) => c.flowType === ft);
    if (inGroup.length) groups.push({ flowType: ft, categories: inGroup });
  }
  const ungrouped = categories.filter((c) => !c.flowType);
  if (ungrouped.length) groups.push({ flowType: null, categories: ungrouped });
  return groups;
}

/** Flat list of selectable names in display order (for keyboard nav). */
export function flattenGroups(groups: PickerGroup[]): string[] {
  return groups.flatMap((g) => g.categories.map((c) => c.name));
}

/** Move the highlight index, wrapping at both ends. -1 = none. */
export function moveHighlight(current: number, delta: number, count: number): number {
  if (count === 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/** True when the typed text would create a new category. */
export function isNewCategoryName(categories: PickerCategory[], text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return !categories.some((c) => c.name.toLowerCase() === t.toLowerCase());
}
