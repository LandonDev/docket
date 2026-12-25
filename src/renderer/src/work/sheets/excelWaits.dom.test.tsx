// @vitest-environment jsdom
/**
 * What waits in Excel, on the sheet's bar (excelWaits.tsx): the words for each count and each place the switch
 * goes, and the one line drawn in the bar's own type, with the whole of it in a tip only while it is cut.
 */
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { waitsWords } from "./excelWaits";

afterEach(cleanup);

describe("the words", () => {
  it("says many as open and one as opens, starting as a sentence does", () => {
    expect(waitsWords({ parts: ["2 pivot tables", "macros"], to: "excel" }, "package")).toBe("2 pivot tables and macros open in Excel");
    expect(waitsWords({ parts: ["a pivot table"], to: "excel" }, "package")).toBe("A pivot table opens in Excel");
    expect(waitsWords({ parts: ["Power Query"], to: "excel" }, "package")).toBe("Power Query opens in Excel");
    expect(waitsWords({ parts: ["macros"], to: "excel" }, "package")).toBe("Macros open in Excel");
    expect(waitsWords({ parts: ["links to 3 other workbooks"], to: "excel" }, "package")).toBe("Links to 3 other workbooks open in Excel");
    expect(waitsWords({ parts: ["a pivot table", "a chart"], to: "excel" }, "package")).toBe("A pivot table and a chart open in Excel");
    expect(waitsWords({ parts: ["2 pivot tables", "12 charts", "macros", "a slicer"], to: "excel" }, "package")).toBe("2 pivot tables, 12 charts, macros and a slicer open in Excel");
  });

  it("says nothing with nothing counted, and nothing for a workbook Excel or Google holds", () => {
    expect(waitsWords(undefined, "package")).toBeNull();
    // A file that could not be opened here has the switch and no count: the state line says why.
    expect(waitsWords({ parts: [], to: "excel" }, "package")).toBeNull();
    expect(waitsWords({ parts: ["formatting", "inserting rows and columns"], to: "google" }, "package")).toBeNull();
    for (const store of ["lifeos", "tcsheet", "csv", undefined] as const) expect(waitsWords({ parts: ["formatting"], to: "excel" }, store)).toBeNull();
  });
});
