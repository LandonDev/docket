// The sheet-view proof's page: work-kit's grid and format row on an agent-shaped workbook (a bold header,
// hundreds of rows), its header row and first column frozen, with nothing else around it.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SHEET_CONTROLS, SheetCanvas, SheetToolbar, type SheetHandle } from "work-kit/sheet";

const ROWS = 600;
const HEADER = ["Name", "Team", "Miles", "Paid", "Joined", "Reviewed"];
const cellData: Record<number, Record<number, { v: string | number; s?: string; t?: number }>> = {
  0: Object.fromEntries(HEADER.map((v, c) => [c, { v, s: "h" }])),
};
for (let r = 1; r < ROWS; r++) {
  cellData[r] = {
    0: { v: `Person ${r}` },
    1: { v: `Team ${r % 7}` },
    2: { v: (r * 13) % 97, t: 2 },
    3: { v: r % 2 ? "Yes" : "No" },
    4: { v: 45900 + (r % 60), s: "d", t: 2 },
  };
}
const params = new URLSearchParams(location.search);
const frozen = Number(params.get("rows") ?? 1);
const columns = Number(params.get("columns") ?? 1);
const workbook = {
  id: "view",
  sheetOrder: ["s1"],
  styles: { h: { bl: 1 }, d: { n: { pattern: "yyyy-mm-dd" } } },
  sheets: {
    s1: {
      id: "s1",
      name: "Sheet1",
      rowCount: ROWS + 100,
      columnCount: 15,
      cellData,
      ...(frozen || columns ? { freeze: { ySplit: frozen, xSplit: columns, startRow: frozen || -1, startColumn: columns || -1 } } : {}),
    },
  },
};

function Page() {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [handle, setHandle] = useState<SheetHandle | null>(null);
  (window as unknown as { __sheet: SheetHandle | null }).__sheet = handle;
  const guest = params.has("guest");
  return (
    <div ref={setBox} data-editor-keys="sheet" className="flex h-full flex-col">
      {guest ? null : <SheetToolbar sheet={handle} boundary={box} mac={false} editorKeys controls={[...SHEET_CONTROLS, "freeze"]} />}
      <SheetCanvas snapshot={workbook} dataChrome filter={guest ? "mine" : true} layout={guest ? undefined : ["freeze", "hide", "order"]} readOnly={params.has("read") || guest} fitFrozen={guest} onReady={setHandle} className="min-h-0 flex-1" />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
