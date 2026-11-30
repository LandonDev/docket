// The sheet-typing guard's page: work-kit's grid and format row as the app and the hosted page mount them,
// on a workbook shaped like an agent's (a bold header, hundreds of rows of text), with nothing else around it.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SheetCanvas, SheetToolbar, type SheetHandle } from "work-kit/sheet";

const ROWS = 400;
const HEADER = ["Name", "Team", "Miles", "Paid", "Notes", "Reviewed"];
const cellData: Record<number, Record<number, { v: string | number; s?: string }>> = {
  0: Object.fromEntries(HEADER.map((v, c) => [c, { v, s: "h" }])),
};
for (let r = 1; r < ROWS; r++) {
  cellData[r] = { 0: { v: `Person ${r}` }, 1: { v: `Team ${r % 7}` }, 2: { v: (r * 13) % 97 }, 3: { v: r % 2 ? "Yes" : "No" } };
}
const workbook = {
  id: "typing",
  sheetOrder: ["s1"],
  styles: { h: { bl: 1 } },
  sheets: { s1: { id: "s1", name: "Sheet1", rowCount: ROWS + 100, columnCount: 15, cellData } },
};

function Page() {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [handle, setHandle] = useState<SheetHandle | null>(null);
  (window as unknown as { __sheet: SheetHandle | null }).__sheet = handle;
  return (
    <div ref={setBox} data-editor-keys="sheet" className="flex h-full flex-col">
      <SheetToolbar sheet={handle} boundary={box} mac={false} editorKeys />
      <SheetCanvas snapshot={workbook} dataChrome onReady={setHandle} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
