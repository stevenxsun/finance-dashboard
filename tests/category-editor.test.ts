import { describe, expect, it } from "vitest";
import { syncEditorValue } from "@/lib/category-editor";

describe("syncEditorValue", () => {
  it("follows the server value after an undo (edited value reverts)", () => {
    // Row was edited to "Dining Out"; undo restores "Groceries" server-side.
    expect(syncEditorValue("Dining Out", "Dining Out", "Groceries")).toBe("Groceries");
  });

  it("follows the server value after a merchant-scope edit on another row", () => {
    expect(syncEditorValue("Groceries", "Groceries", "Dining Out")).toBe("Dining Out");
  });

  it("keeps unsaved typing when the server value changes underneath", () => {
    expect(syncEditorValue("Travel", "Groceries", "Dining Out")).toBe("Travel");
  });

  it("keeps the local value when the server value has not changed", () => {
    expect(syncEditorValue("Travel", "Groceries", "Groceries")).toBe("Travel");
    expect(syncEditorValue("Groceries", "Groceries", "Groceries")).toBe("Groceries");
  });

  it("is a no-op echo after a save refreshes to the just-saved value", () => {
    expect(syncEditorValue("Dining Out", "Groceries", "Dining Out")).toBe("Dining Out");
  });
});
