// What a thread's waiting sends ask of him, said where he writes (docs/DESIGN.md "A thread's head").
import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { needsHim } from "@shared/work/outboxCount";
import { sendWords } from "@shared/work/threadRecord";
import { X } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { Sheet, SheetClose, SheetContent } from "../../components/ui/sheet";
import { useEnvironments } from "../../lib/connection";
import { sessionStore } from "../../lib/tcserver/store";
import { writtenUnder } from "../../lib/threads/agents";
import { needLinePort, type LineNeed } from "../../lib/threads/needLinePort";
import { useWorkspaces } from "../../lib/tcserver/workspaces";
import { shell } from "../../stores/shell";
import { HeldDetail, rememberOutboxTab } from "../../work/outbox/OutboxView";
import { useOutbox, type HostItem } from "../../work/outbox/store";
import { NeedLine } from "../threads/NeedLine";
import { layoutWords } from "../../lib/layoutWords";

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
            workspace={workspaces.find((w) => w.environmentId === item.environmentId && w.id === item.workspaceId)?.name ?? layoutWords().chats}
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
 * The waiting sends of a thread's tree: the ones the thread wrote and the ones its agents wrote, at any depth, as the
 * host's record groups them under the root (work/threads/record.ts `heldMap`). An item names its writer alone, so the
 * tree comes from the store's parent links, read again when a meta under this thread changes. The Outbox's own store
 * keeps the items current: a send or a discard recounts, and the last one leaves nothing. Whose Outbox holds an item
 * does not count (`writtenUnder`): a job's send waits at the job's home while its thread runs on another computer.
 */
function useTreeSends(sessionId: string): HostItem[] {
  const waiting = useOutbox().waiting;
  const quiet = needLinePort.adds?.sendQuiet;
  const pick = (): HostItem[] =>
    waiting.filter((item) => needsHim(item) && !!item.sessionId && writtenUnder(item.sessionId, sessionId) && !quiet?.(item.sessionId, `${item.ref.at}:${item.ref.id}`));
  const subscribe = useCallback(
    (listener: () => void) =>
      sessionStore.onMetaChange((changes) => {
        if (changes.affected.has(sessionId)) listener();
      }),
    [sessionId],
  );
  // The items are named from the snapshot, never by a second `pick()`: a built window keeps a call's answer while
  // its inputs stand (the React Compiler), and a clear changes none of them, only the writer's record.
  const keys = new Set(useSyncExternalStore(subscribe, () => pick().map(keyOf).join("\n")).split("\n"));
  return waiting.filter((item) => keys.has(keyOf(item)));
}

const NONE: readonly LineNeed[] = [];

/** Threads whose head shows its held rows on screen now: the line over the composer would name the same items twice. */
const headsInView = new Set<string>();
const headListeners = new Set<() => void>();
const subscribeHeads = (listener: () => void): (() => void) => {
  headListeners.add(listener);
  return () => void headListeners.delete(listener);
};
function setHeadInView(sessionId: string, on: boolean): void {
  if (headsInView.has(sessionId) === on) return;
  if (on) headsInView.add(sessionId);
  else headsInView.delete(sessionId);
  for (const listener of headListeners) listener();
}

/**
 * The head's side of that: the ref for its section, watched while `on` (it lists held rows). In view sets the mark,
 * out of view or unmounted clears it. Nothing where the window cannot watch an element, so the line stays.
 */
export function useHeldRowsInView(sessionId: string | undefined, on: boolean): RefObject<HTMLElement | null> {
  const section = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const node = section.current;
    if (!sessionId || !on || !node || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => setHeadInView(sessionId, entries[entries.length - 1]?.isIntersecting === true));
    watch.observe(node);
    return () => {
      watch.disconnect();
      setHeadInView(sessionId, false);
    };
  }, [sessionId, on]);
  return section;
}

/**
 * The line over the composer of a thread whose tree has sends waiting in the Outbox: the words its row and its outcome
 * use ("2 mails to send", a failed one "Couldn't send" in red) and one press, which asks the strip to open the item to
 * act on first (a failed send, else the oldest). While a turn's row holds the slot (`turn`) it is the quiet button
 * before the turn's actions. Held is muted with the Outbox's glyph, never amber. Nothing for a tree with no waiting
 * send, and nothing while the head's own held rows are on screen, which name the same items with the same press.
 *
 * A layout whose rows say Needs you and may clear it (`needLinePort`) keeps the line with the head's rows in view,
 * as its Clear lives here alone, and says the state as the row does. `also` is what else the strip's row names (a
 * stop): the one Clear puts those away with the sends, and stands by itself once no send is left to name.
 */
export function HeldNeed({
  sessionId,
  axis,
  turn = false,
  onOpen,
  also = NONE,
}: {
  sessionId: string;
  axis: string;
  turn?: boolean;
  onOpen: (key: string) => void;
  also?: readonly LineNeed[];
}) {
  const mine = useTreeSends(sessionId);
  const shown = useSyncExternalStore(subscribeHeads, () => headsInView.has(sessionId));
  const need = sendWords(mine);
  const first = mine.find((item) => item.state === "failed") ?? mine.reduce<HostItem | null>((old, item) => (!old || item.createdAt < old.createdAt ? item : old), null);
  const Clear = needLinePort.adds?.Clear;
  const title = sessionStore.metaOf(sessionId)?.title || "this thread";
  if (!need || !first || (shown && !Clear)) return Clear && also.length > 0 ? <Clear needs={also} title={title} /> : null;
  return (
    <NeedLine
      tone={need.tone}
      words={need.words}
      label={need.tone === "failed" ? "Open the send that failed" : `Open ${need.words}`}
      onOpen={() => onOpen(keyOf(first))}
      turn={turn}
      named={!!Clear}
      axis={axis}
      clear={Clear ? <Clear needs={[...also, ...mine.map((item) => ({ sessionId: item.sessionId!, send: `${item.ref.at}:${item.ref.id}` }))]} title={title} /> : undefined}
    />
  );
}

/** The sheet for the line's press, mounted once by the strip so it outlives a turn's start or end under it. */
export function HeldNeedSheet({ sessionId, openKey, onClose }: { sessionId: string; openKey: string | null; onClose: () => void }) {
  const mine = useTreeSends(sessionId);
  return <HeldItemSheet item={openKey ? (mine.find((item) => keyOf(item) === openKey) ?? null) : null} onClose={onClose} />;
}
