import { createElement } from "react";
import { defineChunk } from "../../lib/lazyChunk";
import { Table } from "../icons";
import { defineCanvasKind, type CanvasKindDef } from "../canvas/kind";
import { SheetBones } from "./bones";
import type { SheetState } from "./SheetBody";

/**
 * The sheet kind of canvas item (docs/agents/work-sheets.md). The body is
 * its own chunk, with work-kit's grid (Univer) and its formula worker
 * behind it, about 20 MB in all; this file rides the canvas chunk, so it
 * stays small.
 */
export const sheetCanvas: CanvasKindDef = defineCanvasKind<SheetState>({
  kind: "sheet",
  label: "Sheet",
  icon: Table,
  opens: {
    sources: [{ at: "lifeos", table: "sheets" }, { at: "microsoft", app: "excel" }],
    mime: ["application/vnd.google-apps.spreadsheet", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.ms-excel.sheet.macroEnabled.12", "text/csv"],
    // (an .xls, .ods or .tsv opens as an Excel copy the host makes: formatsIn.ts)
    ext: ["tcsheet", "xlsx", "xlsm", "csv", "xls", "ods", "tsv"],
  },
  phone: "web",
  guestable: true,
  history: true,
  // As SheetBody's own first wait draws it (`SheetSkeleton`): the format row held until the view says there is none.
  bones: (_item, progress) => createElement(SheetBones, { row: true, formula: progress ?? null }),
  chunk: defineChunk("work-sheets-canvas", () => import("./SheetBody")),
});
