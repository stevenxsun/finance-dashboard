import { describe, expect, it } from "vitest";
import { displayedEditorValue, editorMessageVisible } from "@/lib/category-editor";

describe("displayedEditorValue", () => {
  it("shows the server category when there is no draft", () => {
    expect(displayedEditorValue(null, "Groceries")).toBe("Groceries");
  });

  it("follows the server value after an undo (draft cleared on save)", () => {
    // Save cleared the draft; undo refreshes the server value back.
    expect(displayedEditorValue(null, "Dining Out")).toBe("Dining Out");
    expect(displayedEditorValue(null, "Groceries")).toBe("Groceries");
  });

  it("keeps unsaved typing over the server value", () => {
    expect(displayedEditorValue("Travel", "Groceries")).toBe("Travel");
    // Even if the server value moves underneath (merchant edit elsewhere).
    expect(displayedEditorValue("Travel", "Dining Out")).toBe("Travel");
  });

  it("an empty-string draft (user cleared the input) still wins", () => {
    expect(displayedEditorValue("", "Groceries")).toBe("");
  });
});

describe("editorMessageVisible", () => {
  it("shows the confirmation while the server category is the one it refers to", () => {
    expect(editorMessageVisible("Dining Out", "Dining Out")).toBe(true);
  });

  it("hides the confirmation after an undo moves the server category", () => {
    expect(editorMessageVisible("Dining Out", "Groceries")).toBe(false);
  });

  it("hides when there is no message", () => {
    expect(editorMessageVisible(null, "Groceries")).toBe(false);
  });
});
