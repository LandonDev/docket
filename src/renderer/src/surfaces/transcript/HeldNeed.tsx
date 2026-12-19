// What a Work thread's waiting sends ask of him, said where he writes (docs/DESIGN.md "A thread's head").
import { useState } from "react";
import { needsHim } from "@shared/work/outboxCount";
import { sendWords } from "@shared/work/threadRecord";
import { Outbox, X } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Sheet, SheetClose, SheetContent } from "../../components/ui/sheet";
import { StatusMark } from "../../components/ui/status";
import { useEnvironments } from "../../lib/connection";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { shell } from "../../stores/shell";
import { HeldDetail, rememberOutboxTab } from "../../work/outbox/OutboxView";
import { useOutbox, type HostItem } from "../../work/outbox/store";

const keyOf = (item: HostItem): string => `${item.environmentId}:${item.ref.at}:${item.ref.id}`;

/** A held item by itself in a 520px sheet, where he sends or discards it: the head's row and the composer's line open the same one. */
export function HeldItemSheet({ item, onClose }: { item: HostItem | null; onClose: () => void }) {
  const workspaces = useWorkspaces();
  const environments = useEnvironments();
  return (
    <Sheet open={item !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" width={520} showCloseButton={false} aria-label={item?.summary ?? "Held item"} data-work-head-held>
        <div className="flex h-10 shrink-0 items-center justify-end border-b border-border ps-8 pe-6">
          <SheetClose aria-label="Close" render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}>
            <X />
          </SheetClose>
        </div>
        {item ? (
          <HeldDetail
            key={keyOf(item)}
            item={item}
            workspace={workspaces.find((w) => w.environmentId === item.environmentId && w.id === item.workspaceId)?.name ?? "Work Chats"}
            host={environments.find((e) => e.id === item.environmentId)?.name ?? "A host"}
            alone
            via="outbox"
            onOpenSession={onClose}
            onPressed={onClose}
            onReview={() => {
              onClose();
              rememberOutboxTab("done");
              shell.openOutbox();
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The line over the composer of a Work thread at rest whose sends wait in the Outbox: the words its row and its
 * outcome use ("2 mails to send", a failed one "Couldn't send" in red) and one press, which opens the item to act on
 * first (a failed send, else the oldest) in the head's sheet. Held is muted with the Outbox's glyph, never amber. It
 * reads the Outbox's own store, kept current by its pushes, so a send or a discard recounts the line and the last one
 * ends it. Nothing for a thread with no waiting send. Its glyph stands on the strip's axis (`axis`, WorkingStrip.tsx).
 */
export function HeldNeed({ sessionId, axis }: { sessionId: string; axis: string }) {
  const waiting = useOutbox().waiting;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const mine = waiting.filter((item) => item.sessionId === sessionId && needsHim(item));
  const need = sendWords(mine);
  const first = mine.find((item) => item.state === "failed") ?? mine.reduce<HostItem | null>((old, item) => (!old || item.createdAt < old.createdAt ? item : old), null);
  return (
    <>
      {need && first ? (
        <div data-held-need className="flex min-w-0 flex-1 items-center gap-1">
          {need.tone === "failed" ? (
            <StatusMark state="failed" word={need.words} className={axis} />
          ) : (
            <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
              <span className="grid w-7 shrink-0 place-items-center">
                <Outbox className="size-3.5" />
              </span>
              <span className="truncate">{need.words}</span>
            </span>
          )}
          <Button variant="secondary" size="xs" className="ml-auto shrink-0" aria-label={need.tone === "failed" ? "Open the send that failed" : `Open ${need.words}`} onClick={() => setOpenKey(keyOf(first))}>
            Open
          </Button>
        </div>
      ) : null}
      <HeldItemSheet item={openKey ? (mine.find((item) => keyOf(item) === openKey) ?? null) : null} onClose={() => setOpenKey(null)} />
    </>
  );
}
