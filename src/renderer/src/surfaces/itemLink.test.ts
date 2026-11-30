import { describe, expect, it } from "vitest";
import { itemOpenedBy } from "./itemLink";

const ID = "3f2b8c1e-9a4d-4e2f-b7c6-1d2e3f4a5b6c";

describe("itemOpenedBy", () => {
  it("reads the item a Work tool opened, in each way the tools say it", () => {
    expect(itemOpenedBy(`Opened Budget.xlsx (${ID}).`)).toBe(ID);
    expect(itemOpenedBy(`Made Run of show.tcdoc and opened it in the canvas as item ${ID}. Change it with doc_write.`)).toBe(ID);
    expect(itemOpenedBy(`Opened Plan.docx in the canvas (${ID}), from a copy on this host.`)).toBe(ID);
    expect(itemOpenedBy(`Opened Q3 as item ${ID}.`)).toBe(ID);
  });

  it("reads nothing from an answer that opened nothing", () => {
    expect(itemOpenedBy(`Closed Budget.xlsx (${ID}).`)).toBeNull();
    expect(itemOpenedBy(`Held the mail for his press (${ID}).`)).toBeNull();
    expect(itemOpenedBy(undefined)).toBeNull();
  });
});
