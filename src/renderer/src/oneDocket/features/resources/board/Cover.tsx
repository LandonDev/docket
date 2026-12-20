import { useEffect, useRef, useState } from "react";
import { Plus } from "../../../../chrome/icons";
import { Bones } from "../../../../components/bones";
import { Tip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { loadToast } from "../../../../components/ui/toaster";
import { registry } from "../../../../lib/connection";
import { defineChunk } from "../../../../lib/lazyChunk";
import { workErrorWords } from "../../../../lib/workErrorWords";
import type { Ask } from "../model";
import { BoardBones } from "./BoardBones";
import { closeBoard, openBoard, type OpenBoard } from "./store";

/**
 * The board over the Resources pane (docs/agents/resources.md "Boards"). xyflow lives in its own chunk: nothing of it
 * loads until a board opens, and the New board button warms it on hover.
 */
const boardChunk = defineChunk("resourcesBoard", () => import("./Board"));
const Board = boardChunk.surface("Board", <Opening />);

function Opening() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="h-12 shrink-0 border-b border-border" />
      <Bones label="Loading board" fill>
        <BoardBones />
      </Bones>
    </div>
  );
}

export function BoardCover({ board }: { board: OpenBoard }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={board.title}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          closeBoard();
        }
      }}
      className="z-20 col-start-2 row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col bg-background outline-none"
    >
      <Board key={`${board.environmentId}:${board.id}`} environmentId={board.environmentId} id={board.id} title={board.title} onClose={closeBoard} />
    </section>
  );
}

/** A new, empty board on the first computer the scope asks, open at once for him to draw on. */
export function NewBoard({ asks, refresh }: { asks: readonly Ask[]; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const ask = asks[0];
  async function make() {
    if (!ask) return;
    setBusy(true);
    try {
      const title = "Untitled board";
      const { id } = await registry.linkOf(ask.environmentId).request<{ id: string }>("resources.board.make", { scope: ask.scope, title }, { retry: false });
      openBoard({ environmentId: ask.environmentId, id, title });
      refresh();
    } catch (err) {
      void loadToast().then((toast) => toast.error(workErrorWords(err) || "The board was not made"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Tip label="New board">
      <Button variant="ghost" size="icon-sm" aria-label="New board" className="text-muted-foreground" disabled={busy || !ask} onClick={() => void make()} {...boardChunk.intent}>
        <Plus aria-hidden />
      </Button>
    </Tip>
  );
}
