import { Terminal } from "../../chrome/icons";
import { defineChunk } from "../../lib/lazyChunk";
import { defineCanvasKind, type CanvasKindDef } from "../../work/canvas/kind";

/**
 * A server's terminal beside a job's thread (docs/agents/servers.md "9. Terminals in threads"). Its source names the
 * terminal the Servers service keeps, so closing the item leaves it running. The body is its own chunk; this file
 * rides the canvas chunk, so it stays small.
 */
export const terminalCanvas: CanvasKindDef = defineCanvasKind({
  kind: "terminal",
  label: "Terminal",
  icon: Terminal,
  opens: { sources: [{ at: "server" }] },
  phone: "native",
  guestable: false,
  bar: false,
  chunk: defineChunk("work-servers-canvas", () => import("./TerminalCanvas")),
});
