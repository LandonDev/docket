import { cn } from "../../../../lib/cn";
import type { BoardLayout } from "./store";

/** A board's bones while it opens: three boxes and a note where the board will stand. No xyflow here: the cover's fallback draws them too. */
export function BoardBones() {
  return (
    <div className="relative size-full">
      <div className="absolute top-[30%] left-[22%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[30%] left-[48%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[52%] left-[35%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[52%] left-[62%] h-20 w-52 rounded-md bg-muted" />
    </div>
  );
}

/**
 * The board's body under its header, as the layout places it (the bones and the board alike): the pane's left 70%
 * beside its thread, the thread never under 360 px (the shell gives it the same room: oneDocket/root/OneApp.tsx); the
 * whole pane alone; kept but unseen while the thread is shown over it.
 */
export const bodyClass = (layout: BoardLayout): string =>
  cn("pointer-events-auto flex min-h-0 flex-1 flex-col bg-background", layout === "beside" && "w-[min(70%,calc(100%-360px))] border-e border-border", layout === "over" && "hidden");
