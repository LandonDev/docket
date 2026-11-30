// bun run ui:preview src/renderer/src/work/canvas/kindBones.preview.tsx#EditorBones --shot --fresh
// Each editor's own shape while it loads (docs/agents/loading-bones.md "The editors"), as the pane draws it while the
// kind's code comes: a document's, a sheet's, a deck's and a PDF's, in a pane's own size.
import type { CanvasItem, CanvasKind } from "@shared/work";
import { ItemSkeleton } from "./ItemBones";
import { CANVAS } from "./registry";

const item = (kind: CanvasKind) => ({ id: "sample:1", kind, title: "Sample", source: { at: "file" } }) as unknown as CanvasItem;

export function EditorBones({ kind = "document" }: { kind?: CanvasKind }) {
  return <div className="flex h-[560px] w-full flex-col overflow-hidden rounded-xl border border-border bg-background">{CANVAS[kind].bones?.(item(kind)) ?? <ItemSkeleton />}</div>;
}
