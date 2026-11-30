/**
 * A Work tool call that opened an item in its thread's pane (canvas_open, doc_create, sheet_create, slides_new,
 * files_open and their kin) says so in its answer: "Opened Budget (<id>).", "…opened it in the canvas as item <id>.".
 * The item's id read back from those words, so the row can show the item again once its tab was closed
 * (docs/agents/work-canvas.md "Open beside chat"). First paint: plain text in, an id out.
 */
const ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OPENED = new RegExp(`\\b[Oo]pened\\b[^\\n]*?(?:as item (${ID})|\\((${ID})\\))`);

export function itemOpenedBy(detail: string | undefined): string | null {
  const hit = detail ? OPENED.exec(detail) : null;
  return hit ? (hit[1] ?? hit[2] ?? null) : null;
}
