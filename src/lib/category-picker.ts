import { FLOW_TYPES, isDirectionAllowed, type FlowType } from "./flow-types";

/**
 * Keep only categories that accept the given transaction direction
 * (direction rule: earned categories take credits, living/mortgage
 * take debits). Categories without a flow type pass through — the
 * server enforces the rule regardless.
 */
export function filterByDirection(
  categories: PickerCategory[],
  direction: "debit" | "credit" | undefined,
): PickerCategory[] {
  if (!direction) return categories;
  return categories.filter((c) => !c.flowType || isDirectionAllowed(c.name, c.flowType, direction === "debit"));
}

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

/**
 * Whether a scroll event should close the popover. Scrolling inside
 * the popover's own list must never close it (the window capture-phase
 * scroll listener otherwise fires for the list's own scrolling and
 * the dropdown vanishes instead of scrolling); page/container scroll
 * outside the popover closes it so the fixed popover cannot detach
 * from its anchor.
 */
export function shouldCloseOnScroll(withinPopover: boolean): boolean {
  return !withinPopover;
}

/**
 * scrollTop that keeps an item visible inside the list viewport
 * ("nearest" semantics): unchanged when the item is already fully
 * visible, otherwise the minimum adjustment. Used instead of
 * scrollIntoView, which can also scroll page ancestors and trip the
 * close-on-page-scroll behaviour during keyboard navigation.
 */
export function scrollTopToReveal(
  scrollTop: number,
  viewportHeight: number,
  itemTop: number,
  itemHeight: number,
): number {
  if (itemTop < scrollTop) return itemTop;
  if (itemTop + itemHeight > scrollTop + viewportHeight) {
    return itemTop + itemHeight - viewportHeight;
  }
  return scrollTop;
}

/** True when the typed text would create a new category. */
export function isNewCategoryName(categories: PickerCategory[], text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return !categories.some((c) => c.name.toLowerCase() === t.toLowerCase());
}
