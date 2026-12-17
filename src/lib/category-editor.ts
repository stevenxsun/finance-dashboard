/**
 * Display-state logic for the per-row category editor.
 *
 * The editor holds an optional local draft (unsaved typing). The
 * displayed value is the draft when present, otherwise the
 * server-rendered category — so after an Undo or Revert refreshes the
 * server value, the row follows it immediately with no state-sync
 * bookkeeping. (The previous prev-server-value sync could leave the
 * pre-undo category on screen when a save's refresh and an undo's
 * refresh interleaved.) Saving clears the draft, handing display
 * back to the server value.
 */
export function displayedEditorValue(draft: string | null, serverCategory: string): string {
  return draft ?? serverCategory;
}

/**
 * A confirmation message ("Saved", "Reverted") refers to the server
 * category at the moment it was set. Once the server category moves
 * again (e.g. an Undo), the message no longer describes the row and
 * is hidden.
 */
export function editorMessageVisible(
  messageForCategory: string | null,
  serverCategory: string,
): boolean {
  return messageForCategory !== null && messageForCategory === serverCategory;
}
