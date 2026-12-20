import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Plus, Workflow } from "../../../../chrome/icons";
import { Bones } from "../../../../components/bones";
import { Tip } from "../../../../components/tip";
import { Button } from "../../../../components/ui/button";
import { loadToast } from "../../../../components/ui/toaster";
import { cn } from "../../../../lib/cn";
import { registry } from "../../../../lib/connection";
import { defineChunk } from "../../../../lib/lazyChunk";
import { workErrorWords } from "../../../../lib/workErrorWords";
import type { Ask } from "../model";
import { BoardBones, bodyClass } from "./BoardBones";
import { boardLayoutNow, boardNow, closeBoard, openBoard, setBoardLayout, subscribeBoard, type OpenBoard } from "./store";

/**
 * The board over the pane (docs/agents/resources.md "Boards"), opened the way the Work canvas opens a file: a thread's
 * board on the left 70% with the thread live on the right, never under 360 px; the conversation toggle folds the
 * thread and the board takes the pane. Narrower than both need, the board is alone and the toggle shows the thread
 * under the board's header. His own board covers the pane. xyflow lives in its own chunk: nothing of it loads until a
 * board opens, and the New board button warms it on hover.
 */
const boardChunk = defineChunk("resourcesBoard", () => import("./Board"));
const Board = boardChunk.surface("Board", <Opening />);

/** The pane's width from which the board and its thread both fit: 480 px of board beside 360 of thread. */
export const BESIDE_FROM = 840;

function Opening() {
  const board = useSyncExternalStore(subscribeBoard, boardNow);
  const layout = useSyncExternalStore(subscribeBoard, boardLayoutNow);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="pointer-events-auto flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background ps-4 pe-2">
        <Workflow aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-sm leading-5 font-semibold">{board?.title}</span>
      </div>
      <div className={bodyClass(layout)}>
        <div className="h-8 shrink-0 border-b border-border" />
        <Bones label="Loading board" fill>
          <BoardBones />
        </Bones>
      </div>
    </div>
  );
}

export function BoardCover({ board, atThread }: { board: OpenBoard; atThread: boolean }) {
  const box = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  // His press on the conversation toggle; until he presses, the pane's width decides.
  const [chat, setChat] = useState<boolean | null>(null);
  useEffect(() => box.current?.focus(), []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const wide = width >= BESIDE_FROM;
  const open = atThread && (chat ?? wide);
  const layout = !open ? null : wide ? "beside" : "over";
  useLayoutEffect(() => setBoardLayout(layout), [layout]);
  useEffect(() => () => setBoardLayout(null), []);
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
      // Beside its thread the cover lets the pointer through to the thread wherever it draws nothing.
      className={cn("z-20 col-start-2 row-start-2 row-end-4 flex min-h-0 min-w-0 flex-col outline-none", layout ? "pointer-events-none" : "bg-background")}
    >
      <Board
        key={`${board.environmentId}:${board.id}`}
        board={board}
        layout={layout}
        narrow={!wide}
        chat={atThread ? { open, toggle: setChat } : null}
        onClose={closeBoard}
      />
    </section>
  );
}

/** A new, empty board on the first computer the scope asks, open at once with its name ready to type. */
export function NewBoard({ asks, refresh }: { asks: readonly Ask[]; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const ask = asks[0];
  async function make() {
    if (!ask) return;
    setBusy(true);
    const title = "Untitled board";
    await registry
      .linkOf(ask.environmentId)
      .request<{ id: string }>("resources.board.make", { scope: ask.scope, title }, { retry: false })
      .then(
        ({ id }) => {
          openBoard({ environmentId: ask.environmentId, id, title, madeAt: Date.now(), naming: true });
          refresh();
        },
        (err: unknown) => void loadToast().then((toast) => toast.error(workErrorWords(err) || "The board was not made")),
      );
    setBusy(false);
  }
  return (
    <Tip label="New board">
      <Button variant="ghost" size="icon-sm" aria-label="New board" className="text-muted-foreground" disabled={busy || !ask} onClick={() => void make()} {...boardChunk.intent}>
        <Plus aria-hidden />
      </Button>
    </Tip>
  );
}
