/**
 * Decide what a category editor input should show after the server-rendered
 * category changes (e.g. an Undo, a Revert, or a merchant-scope edit on
 * another row followed by router.refresh()).
 *
 * The editor keeps the input text in local state, seeded from the server
 * value. When the server value moves, follow it — unless the user has
 * unsaved typing that differs from the previous server value, in which
 * case their typing wins.
 */
export function syncEditorValue(
  localValue: string,
  previousServerCategory: string,
  nextServerCategory: string,
): string {
  if (nextServerCategory === previousServerCategory) return localValue;
  if (localValue === previousServerCategory) return nextServerCategory;
  return localValue;
}
