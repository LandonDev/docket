import { useEffect, useState, type ReactNode } from "react";
import { openServerNamed, SERVER_DRAG } from "../../lib/threadServers";

/** A server dragged onto a thread opens beside it. True while one is over the row, so what a drop does can be drawn. */
export function useServerDrop(row: HTMLElement | null, sessionId: string): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!row) return;
    const carries = (event: DragEvent): boolean => !!event.dataTransfer?.types.includes(SERVER_DRAG);
    // ahead of the composer's own, which takes files
    const onOver = (event: DragEvent): void => {
      if (!carries(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "copy";
      setOver(true);
    };
    const onLeave = (event: DragEvent): void => {
      if (!(event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) setOver(false);
    };
    const end = (): void => setOver(false);
    const onDrop = (event: DragEvent): void => {
      if (!carries(event)) return;
      event.preventDefault();
      event.stopPropagation();
      end();
      const id = event.dataTransfer!.getData(SERVER_DRAG);
      if (id) void openServerNamed(sessionId, id);
    };
    row.addEventListener("dragover", onOver, true);
    row.addEventListener("dragleave", onLeave);
    row.addEventListener("drop", onDrop, true);
    window.addEventListener("dragend", end);
    return () => {
      row.removeEventListener("dragover", onOver, true);
      row.removeEventListener("dragleave", onLeave);
      row.removeEventListener("drop", onDrop, true);
      window.removeEventListener("dragend", end);
      setOver(false);
    };
  }, [row, sessionId]);
  return over;
}

/** What a drop does, over the whole thread, as a file's over the canvas (work/canvas/fileDrop.tsx). */
export function ServerDropLayer() {
  return (
    <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border border-border bg-muted/70 transition-opacity duration-(--dur-fast) ease-(--ease-out) starting:opacity-0">
      <span className="text-[13px] text-muted-foreground">Drop to open</span>
    </div>
  );
}

/** The same for a thread drawn without its view: one with no message yet, or whose messages are still coming. */
export function ServerDrop({ sessionId, children }: { sessionId: string | null; children: ReactNode }) {
  const [row, setRow] = useState<HTMLElement | null>(null);
  const over = useServerDrop(sessionId ? row : null, sessionId ?? "");
  return (
    <div ref={setRow} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {children}
      {over ? <ServerDropLayer /> : null}
    </div>
  );
}
