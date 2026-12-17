/**
 * A failed save's line (fileText.ts `notSavedWords`): "Not saved." and the host's reason, never the host's own lead
 * that says the same again (docs/DESIGN.md "nothing is said twice").
 */
import { describe, expect, it } from "vitest";
import { changedElsewhere, notSavedWords } from "./fileText";

describe("a save that did not land", () => {
  /** Round 2 R1-O8: "Not saved. The document was not stored: the disk is full." */
  it("drops the host's lead that says it was not stored, keeping the reason", () => {
    expect(notSavedWords("the document was not stored: the disk is full")).toBe("Not saved. The disk is full.");
    expect(notSavedWords("The document was not stored: another writer kept storing first")).toBe("Not saved. Another writer kept storing first.");
    expect(notSavedWords("Nothing can be changed in General from here.")).toBe("Not saved. Nothing can be changed in General from here.");
    expect(notSavedWords(null)).toBe("Not saved.");
  });

  it("drops the store's own not found lead, and knows a file that changed elsewhere", () => {
    const stopped = "the document was not stored: not found: this file changed elsewhere";
    expect(notSavedWords(stopped)).toBe("Not saved. This file changed elsewhere.");
    expect(changedElsewhere(stopped)).toBe(true);
    expect(changedElsewhere("the document was not stored: the disk is full")).toBe(false);
  });
});
