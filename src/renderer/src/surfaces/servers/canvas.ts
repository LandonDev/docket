import { Terminal } from "../../chrome/icons";
import { defineChunk } from "../../lib/lazyChunk";
import { defineCanvasKind, type CanvasKindDef } from "../../work/canvas/kind";

/**
 * A server beside a job's thread (docs/agents/servers.md "9. Terminals in threads"): its terminals, the commands the
 * thread ran there and its files, one tab a server. All of it is the Servers service's, so closing the item ends
 * nothing. The body is its own chunk; this file rides the canvas chunk, so it stays small.
 */
export const terminalCanvas: CanvasKindDef = defineCanvasKind({
  kind: "terminal",
  label: "Server",
  icon: Terminal,
  opens: { sources: [{ at: "server" }] },
  phone: "native",
  guestable: false,
  bar: false,
  chunk: defineChunk("work-servers-canvas", () => import("./TerminalCanvas")),
});
